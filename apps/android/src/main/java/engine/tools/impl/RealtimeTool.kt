package engine.tools.impl

import android.util.Base64
import com.example.BuildConfig
import engine.state.CardVariableSink
import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import engine.state.WorkspaceVariableScope
import engine.tools.ToolArgs
import engine.tools.ToolContext
import engine.tools.ToolHandler
import engine.tools.ToolResult
import io.ktor.client.HttpClient
import io.ktor.client.engine.cio.CIO
import io.ktor.client.plugins.sse.SSE
import io.ktor.client.plugins.sse.sseSession
import io.ktor.client.plugins.websocket.DefaultClientWebSocketSession
import io.ktor.client.plugins.websocket.WebSockets
import io.ktor.client.plugins.websocket.webSocketSession
import io.ktor.client.request.header
import io.ktor.http.Url
import io.ktor.sse.ServerSentEvent
import io.ktor.websocket.CloseReason
import io.ktor.websocket.Frame
import io.ktor.websocket.close
import io.ktor.websocket.readText
import io.ktor.websocket.send
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import java.net.InetAddress
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * Realtime channels — `network.realtime@1` (`tools://realtime`).
 *
 * Server-sent events and WebSockets over the **Ktor CIO** engine:
 *
 *  - `connect` (or `sse` / `ws` / `wss`) opens a channel and starts a reader job that buffers
 *    incoming events and pushes them to DivKit variables.
 *  - `read` drains that buffer, `send` writes a WebSocket frame, `status` reports the channel,
 *    `disconnect` closes it.
 *
 * CIO is deliberate. Android enforces `usesCleartextTraffic` in `HttpURLConnection`, OkHttp and
 * the WebView; CIO opens raw sockets, so a LAN `ws://192.168.1.20:8080` works in a **prod**
 * build without enabling cleartext for every origin. [RealtimeUrlPolicy] replaces that switch:
 * a dev build may reach any cleartext host (its manifest already allows it), a prod build may
 * only reach loopback / RFC1918 / link-local / IPv6-ULA addresses.
 *
 * Channels are process state, so this tool is registered as one instance
 * (`NativeToolsSuite.realtimeTool`); a per-call instance would drop every open socket.
 */
class RealtimeTool(
    private val clientFactory: () -> HttpClient = ::defaultClient,
    private val isProd: () -> Boolean = { BuildConfig.WORKSPACE_MODE == "prod" },
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO),
    private val resolve: (String) -> List<InetAddress> = { InetAddress.getAllByName(it).toList() }
) : ToolHandler {
    override val capability: String = "network.realtime@1"
    override val requiredPermissions: Set<String> = setOf("android.permission.INTERNET")

    private val client: HttpClient by lazy(clientFactory)
    private val json = Json { ignoreUnknownKeys = true }
    private val channels = ConcurrentHashMap<String, Channel>()

    private class Channel(
        val key: String,
        val name: String,
        val url: String,
        val transport: String,
        val eventFilter: String?,
        val bufferSize: Int,
        val messageVar: String?,
        val eventsVar: String?,
        val statusVar: String?,
        val reconnect: Boolean
    ) {
        @Volatile var state: String = "CONNECTING"
        @Volatile var lastError: String? = null
        @Volatile var lastEventId: String? = null
        @Volatile var lastMessage: String? = null
        @Volatile var lastEvent: String? = null
        val sent = AtomicInteger(0)
        val received = AtomicInteger(0)
        val buffer = ArrayDeque<String>()
        var socket: DefaultClientWebSocketSession? = null
        var job: Job? = null

        fun record(entry: String) = synchronized(buffer) {
            buffer.addLast(entry)
            while (buffer.size > bufferSize) buffer.removeFirst()
        }

        fun drain(): List<String> = synchronized(buffer) {
            val out = buffer.toList()
            buffer.clear()
            out
        }
    }

    override suspend fun invoke(args: ToolArgs, ctx: ToolContext): ToolResult {
        val op = (args["op"] ?: args["operation"] ?: args["action"] ?: "status").lowercase()
        return try {
            when (op) {
                "connect", "open", "subscribe", "ws", "wss", "sse", "stream", "events" ->
                    connect(args, ctx, op)
                "send", "publish", "emit", "write" -> send(args, ctx)
                "read", "receive", "drain", "next", "poll" -> read(args, ctx)
                "disconnect", "close", "stop" -> disconnect(args, ctx)
                "status", "state", "list", "channels" -> status(args, ctx)
                else -> ToolResult.Failed(capability, "Unsupported realtime operation '$op'")
            }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            ToolResult.Failed(capability, e.message ?: "realtime $op failed")
        }
    }

    // ------------------------------------------------------------------ connect

    private suspend fun connect(args: ToolArgs, ctx: ToolContext, op: String): ToolResult {
        val raw = args["url"] ?: args["endpoint"] ?: args["target"]
            ?: return ToolResult.Failed(capability, "missing url argument")
        val endpoint = RealtimeEndpoint.parse(raw)
            ?: return ToolResult.Failed(capability, "url must be http(s):// or ws(s)://")

        val requested = when (op) {
            "ws" -> "ws"
            "wss" -> "wss"
            "sse", "stream", "events", "subscribe" -> "sse"
            else -> (args["protocol"] ?: "auto").lowercase()
        }
        val transport = when (requested) {
            "ws", "wss" -> requested
            "sse" -> "sse"
            else -> if (endpoint.isSocket) endpoint.scheme else "sse"
        }
        if (transport == "sse" && endpoint.isSocket) {
            return ToolResult.Failed(capability, "protocol=sse needs an http:// or https:// url")
        }
        if (transport != "sse" && !endpoint.isSocket) {
            return ToolResult.Failed(capability, "$transport needs a ws:// or wss:// url")
        }

        RealtimeUrlPolicy.refusal(endpoint, isProd(), args.getFlag("allow_cleartext"), resolve)?.let {
            return ToolResult.Failed(capability, it)
        }

        val channelName = args["channel"]?.takeIf { it.isNotBlank() } ?: "default"
        val key = "${ctx.workspaceId}:$channelName"
        disconnectChannel(channels.remove(key))

        val channel = Channel(
            key = key,
            name = channelName,
            url = endpoint.url,
            transport = transport,
            eventFilter = args["event"]?.takeIf { it.isNotBlank() },
            bufferSize = args.getInt("buffer_size", 50).coerceIn(1, 500),
            messageVar = args["message_var"]?.takeIf { it.isNotBlank() },
            eventsVar = args["events_var"]?.takeIf { it.isNotBlank() },
            statusVar = args["status_var"]?.takeIf { it.isNotBlank() },
            reconnect = args.getFlag("reconnect")
        )
        channels[key] = channel
        args["last_event_id"]?.takeIf { it.isNotBlank() }?.let { channel.lastEventId = it }
        val connectTimeout = args.getInt("connect_timeout_ms", args.getInt("timeout_ms", 8_000)).toLong()
        val started = System.currentTimeMillis()

        if (transport == "sse") {
            channel.job = scope.launch { streamEvents(channel, args, connectTimeout) }
            // The stream is not "connected" until the reader has seen a response, so wait for the
            // reader to settle: a card then gets the real outcome instead of an optimistic CONNECTED.
            withTimeoutOrNull(connectTimeout) {
                while (channel.state == "CONNECTING" && channel.lastError == null) delay(25)
            }
            channel.lastError?.let { reason ->
                disconnectChannel(channels.remove(key))
                return ToolResult.Failed(capability, "could not open $channelName: $reason")
            }
        } else {
            val socket = try {
                withTimeoutOrNull(connectTimeout) {
                    client.webSocketSession(endpoint.url) {
                        headersOf(args).forEach { (name, value) -> header(name, value) }
                    }
                }
            } catch (e: Exception) {
                disconnectChannel(channels.remove(key))
                return ToolResult.Failed(
                    capability,
                    "could not open $channelName: ${e.message ?: "connection failed"}"
                )
            } ?: run {
                disconnectChannel(channels.remove(key))
                return ToolResult.Failed(capability, "could not open $channelName within ${connectTimeout}ms")
            }
            channel.socket = socket
            channel.state = "CONNECTED"
            channel.job = scope.launch { readSocket(channel, socket) }
        }

        pushStatus(channel)
        return ToolResult.Success(
            mapOf(
                "status" to "CONNECTED",
                "connection_state" to channel.state,
                "op" to "connect",
                "channel" to channelName,
                "transport" to transport,
                "url" to endpoint.url,
                "secure" to endpoint.isSecure,
                "latency_ms" to (System.currentTimeMillis() - started),
            )
        )
    }

    private suspend fun streamEvents(channel: Channel, args: ToolArgs, connectTimeout: Long) {
        val heartbeat = args.getInt("heartbeat_ms", 20_000).toLong().coerceAtLeast(1_000)
        var backoff = 250L
        while (scope.isActive && channel.state != "DISCONNECTED") {
            val session = try {
                withTimeoutOrNull(connectTimeout) {
                    client.sseSession(channel.url) {
                        headersOf(args).forEach { (name, value) -> header(name, value) }
                        channel.lastEventId?.let { header("Last-Event-ID", it) }
                    }
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                channel.lastError = e.message ?: "stream failed"
                null
            }
            if (session == null) {
                channel.lastError = channel.lastError ?: "no event stream within ${connectTimeout}ms"
                break
            }
            // An idle stream is a dead stream: cancel it so `reconnect` can start a fresh one.
            val watchdog = scope.launch {
                var seen = channel.received.get()
                while (isActive) {
                    delay(heartbeat)
                    val now = channel.received.get()
                    if (now == seen) {
                        channel.lastError = "no event within ${heartbeat}ms"
                        runCatching { session.cancel() }
                        break
                    }
                    seen = now
                }
            }
            try {
                channel.state = "CONNECTED"
                channel.lastError = null
                pushStatus(channel)
                session.incoming.collect { event -> handleEvent(channel, event) }
                if (channel.state != "DISCONNECTED") channel.state = "CLOSED"
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                channel.lastError = e.message ?: "stream failed"
                channel.state = "ERROR"
            } finally {
                watchdog.cancel()
                runCatching { session.cancel() }
            }
            if (!channel.reconnect || channel.state == "DISCONNECTED") break
            pushStatus(channel)
            delay(backoff)
            backoff = (backoff * 2).coerceAtMost(5_000)
            channel.state = "CONNECTING"
        }
        if (channel.state != "DISCONNECTED") {
            channel.state = if (channel.lastError == null) "CLOSED" else "ERROR"
            pushStatus(channel)
        }
    }

    private fun handleEvent(channel: Channel, event: ServerSentEvent) {
        val name = event.event?.takeIf { it.isNotBlank() } ?: "message"
        if (channel.eventFilter != null && channel.eventFilter != name) return
        val data = event.data.orEmpty()
        channel.received.incrementAndGet()
        channel.lastMessage = data
        channel.lastEvent = name
        event.id?.takeIf { it.isNotBlank() }?.let { channel.lastEventId = it }
        channel.record(
            buildJsonObject {
                put("event", JsonPrimitive(name))
                put("data", JsonPrimitive(data))
                channel.lastEventId?.let { put("id", JsonPrimitive(it)) }
            }.toString()
        )
        channel.messageVar?.let { pushVariable(it, data) }
        channel.eventsVar?.let { name ->
            pushVariable(name, JsonArray(channel.drain().map { Json.parseToJsonElement(it) }).toString())
        }
    }

    private suspend fun readSocket(channel: Channel, socket: DefaultClientWebSocketSession) {
        try {
            for (frame in socket.incoming) {
                when (frame) {
                    is Frame.Text -> recordFrame(channel, frame.readText())
                    is Frame.Binary -> recordFrame(channel, String(frame.data, Charsets.UTF_8))
                    is Frame.Close -> break
                    else -> Unit
                }
            }
            if (channel.state != "DISCONNECTED") channel.state = "CLOSED"
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            if (channel.state != "DISCONNECTED") {
                channel.state = "ERROR"
                channel.lastError = e.message ?: "socket failed"
            }
        } finally {
            pushStatus(channel)
        }
    }

    private fun recordFrame(channel: Channel, text: String) {
        channel.received.incrementAndGet()
        channel.lastMessage = text
        channel.record(
            buildJsonObject {
                put("event", JsonPrimitive("message"))
                put("data", JsonPrimitive(text))
            }.toString()
        )
        channel.messageVar?.let { pushVariable(it, text) }
    }

    // ------------------------------------------------------------------ send / read

    private suspend fun send(args: ToolArgs, ctx: ToolContext): ToolResult {
        val channel = channelOf(args, ctx) ?: return notConnected(args["channel"])
        if (channel.transport == "sse") {
            return ToolResult.Failed(capability, "send is websocket-only; an SSE stream is read-only")
        }
        val socket = channel.socket
            ?: return ToolResult.Failed(capability, "channel '${channel.name}' has no open socket")
        val message = args["message"] ?: args["data"] ?: args["payload"]
            ?: return ToolResult.Failed(capability, "missing message argument")
        val frame = if (args["encoding"]?.lowercase() == "base64") {
            val bytes = runCatching { Base64.decode(message, Base64.DEFAULT) }.getOrNull()
                ?: return ToolResult.Failed(capability, "message is not valid base64")
            Frame.Binary(true, bytes)
        } else {
            Frame.Text(message)
        }
        socket.send(frame)
        channel.sent.incrementAndGet()
        return ToolResult.Success(
            mapOf(
                "status" to "SENT",
                "op" to "send",
                "channel" to channel.name,
                "connection_state" to channel.state,
                "messages_sent" to channel.sent.get(),
            )
        )
    }

    private fun read(args: ToolArgs, ctx: ToolContext): ToolResult {
        val channel = channelOf(args, ctx) ?: return notConnected(args["channel"])
        val max = args.getInt("max_messages", args.getInt("max_events", 50)).coerceIn(1, 500)
        val events = channel.drain().take(max)
        return ToolResult.Success(
            mapOf(
                "status" to "SUCCESS",
                "op" to "read",
                "channel" to channel.name,
                "connection_state" to channel.state,
                "count" to events.size,
                "event_count" to events.size,
                "message_count" to events.size,
                "events_json" to JsonArray(events.map { Json.parseToJsonElement(it) }).toString(),
                "last_message" to (channel.lastMessage ?: ""),
                "last_event" to (channel.lastEvent ?: ""),
                "last_event_id" to (channel.lastEventId ?: ""),
                "messages_received" to channel.received.get(),
            )
        )
    }

    private suspend fun disconnect(args: ToolArgs, ctx: ToolContext): ToolResult {
        val channel = channelOf(args, ctx) ?: return notConnected(args["channel"])
        channels.remove(channel.key)
        disconnectChannel(channel)
        return ToolResult.Success(
            mapOf(
                "status" to "DISCONNECTED",
                "op" to "disconnect",
                "channel" to channel.name,
                "connection_state" to "DISCONNECTED",
                "messages_received" to channel.received.get(),
                "messages_sent" to channel.sent.get(),
            )
        )
    }

    private fun status(args: ToolArgs, ctx: ToolContext): ToolResult {
        val channel = channelOf(args, ctx)
        val mine = channels.values.filter { it.key.startsWith("${ctx.workspaceId}:") }
        val names = mine.map { it.name }
        return ToolResult.Success(
            mapOf(
                "status" to "SUCCESS",
                "op" to "status",
                "channel" to (channel?.name ?: names.firstOrNull() ?: ""),
                "connection_state" to (channel?.state ?: if (names.isEmpty()) "DISCONNECTED" else "CONNECTED"),
                "transport" to (channel?.transport ?: ""),
                "url" to (channel?.url ?: ""),
                "messages_received" to (channel?.received?.get() ?: 0),
                "messages_sent" to (channel?.sent?.get() ?: 0),
                "last_message" to (channel?.lastMessage ?: ""),
                "last_event" to (channel?.lastEvent ?: ""),
                "last_event_id" to (channel?.lastEventId ?: ""),
                "last_error" to (channel?.lastError ?: ""),
                "channels" to buildJsonArray { names.forEach { add(JsonPrimitive(it)) } }.toString(),
                "channel_count" to names.size,
            )
        )
    }

    // ------------------------------------------------------------------ helpers

    /** Closes every channel a workspace opened; `workspace://clear_all` calls this. */
    fun disconnectWorkspace(workspaceId: String) {
        channels.keys.filter { it.startsWith("$workspaceId:") }.forEach { key ->
            disconnectChannel(channels.remove(key))
        }
    }

    /** Closes every channel; the tool is a process singleton, so a test needs this. */
    fun resetForTest() {
        channels.keys.toList().forEach { key -> disconnectChannel(channels.remove(key)) }
    }

    private fun disconnectChannel(channel: Channel?) {
        if (channel == null) return
        channel.state = "DISCONNECTED"
        channel.job?.cancel()
        channel.job = null
        channel.socket?.let { socket ->
            runCatching { socket.cancel() }
            scope.launch { runCatching { socket.close(CloseReason(CloseReason.Codes.NORMAL, "client close")) } }
        }
        channel.socket = null
        pushStatus(channel)
    }

    private fun channelOf(args: ToolArgs, ctx: ToolContext): Channel? {
        val name = args["channel"]?.takeIf { it.isNotBlank() } ?: "default"
        return channels["${ctx.workspaceId}:$name"]
    }

    private fun notConnected(name: String?): ToolResult = ToolResult.Failed(
        capability,
        "realtime channel '${name ?: "default"}' is not connected — call op=connect first"
    )

    private fun pushStatus(channel: Channel) {
        channel.statusVar?.let { pushVariable(it, channel.state) }
    }

    private fun pushVariable(name: String, value: String) {
        val variable = DivVariableValue.Str(value)
        if (WorkspaceVariableScope.isValid(name)) {
            EngineStateBridge.pushUpdate(name, variable)
            return
        }
        scope.launch(Dispatchers.Main.immediate) { CardVariableSink.write(name, variable) }
    }

    private fun headersOf(args: ToolArgs): Map<String, String> {
        val raw = args["headers"] ?: return emptyMap()
        return runCatching {
            json.parseToJsonElement(raw).jsonObject.mapValues { (_, v) -> (v as JsonPrimitive).content }
        }.getOrDefault(emptyMap())
            .filterKeys { key -> key.none { it == '\r' || it == '\n' } }
            .filterValues { value -> value.none { it == '\r' || it == '\n' } }
    }

    companion object {
        fun defaultClient(): HttpClient = HttpClient(CIO) {
            install(WebSockets) { pingIntervalMillis = 20_000 }
            install(SSE)
            // A stream has no total duration of its own; every operation carries its own bound.
            engine { requestTimeout = 0 }
            expectSuccess = false
        }
    }
}

/** A parsed realtime target. Pure data, so the access policy is unit-testable off-device. */
internal data class RealtimeEndpoint(
    val scheme: String,
    val host: String,
    val port: Int,
    val url: String
) {
    val isSecure: Boolean get() = scheme == "wss" || scheme == "https"
    val isSocket: Boolean get() = scheme == "ws" || scheme == "wss"

    companion object {
        fun parse(raw: String): RealtimeEndpoint? {
            val trimmed = raw.trim()
            if (trimmed.isEmpty()) return null
            val url = runCatching { Url(trimmed) }.getOrNull() ?: return null
            val scheme = url.protocol.name.lowercase()
            if (scheme !in setOf("ws", "wss", "http", "https")) return null
            if (url.host.isBlank()) return null
            return RealtimeEndpoint(scheme, url.host, url.port, trimmed)
        }
    }
}

/**
 * Which realtime targets a channel may open.
 *
 * TLS is always allowed. A dev build may use cleartext anywhere — its manifest already sets
 * `usesCleartextTraffic="true"`. A prod build may only use cleartext against a host that
 * resolves exclusively to loopback, RFC1918, link-local or IPv6 unique-local addresses, so a
 * card cannot quietly turn the terminal into a plaintext client for the public internet.
 * `allow_cleartext=true` is the explicit opt-in a prod build needs on top of that.
 */
internal object RealtimeUrlPolicy {
    fun refusal(
        endpoint: RealtimeEndpoint,
        isProd: Boolean,
        allowCleartext: Boolean,
        resolve: (String) -> List<InetAddress>
    ): String? {
        if (endpoint.isSecure) return null
        if (!isProd) return null
        if (!allowCleartext) {
            return "cleartext ${endpoint.scheme}:// refused in a production build — pass " +
                "allow_cleartext=true for a LAN host, or use ${if (endpoint.isSocket) "wss" else "https"}://"
        }
        val addresses = runCatching { resolve(endpoint.host) }.getOrNull().orEmpty()
        if (addresses.isEmpty() || addresses.any { !isLanAddress(it) }) {
            return "cleartext ${endpoint.scheme}://${endpoint.host} refused — a production build may only " +
                "reach LAN/loopback hosts; use ${if (endpoint.isSocket) "wss" else "https"}:// for public hosts"
        }
        return null
    }

    fun isLanAddress(address: InetAddress): Boolean {
        if (address.isLoopbackAddress || address.isSiteLocalAddress || address.isLinkLocalAddress) return true
        val bytes = address.address
        // IPv6 unique-local fc00::/7
        return bytes.size == 16 && (bytes[0].toInt() and 0xfe) == 0xfc
    }
}
