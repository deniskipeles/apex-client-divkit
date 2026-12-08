package com.example

import engine.state.DivVariableValue
import engine.state.EngineStateBridge
import engine.tools.ToolArgs
import engine.tools.ToolContext
import engine.tools.ToolResult
import engine.tools.impl.RealtimeEndpoint
import engine.tools.impl.RealtimeTool
import engine.tools.impl.RealtimeUrlPolicy
import io.ktor.http.ContentType
import io.ktor.server.application.install
import io.ktor.server.cio.CIO as ServerCIO
import io.ktor.server.engine.EmbeddedServer
import io.ktor.server.engine.embeddedServer
import io.ktor.server.response.respondText
import io.ktor.server.routing.get
import io.ktor.server.routing.routing
import io.ktor.server.websocket.WebSockets
import io.ktor.server.websocket.webSocket
import io.ktor.websocket.Frame
import io.ktor.websocket.readText
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.net.InetAddress

/**
 * `tools://realtime` against a real loopback server: an SSE endpoint and a WebSocket echo route
 * served by Ktor CIO, driven through the tool's own operations, plus the cleartext policy that
 * stands in for Android's `usesCleartextTraffic` (CIO opens raw sockets, so the platform flag
 * never sees these requests).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class RealtimeToolTest {

    private val context = ToolContext(workspaceId = "realtime_test") { _, _ -> }
    private var server: EmbeddedServer<*, *>? = null
    private var port = 0
    private val tool = RealtimeTool()

    @After
    fun tearDown() {
        tool.resetForTest()
        server?.stop(100, 200)
        server = null
    }

    private fun startServer() {
        server = embeddedServer(ServerCIO, port = 0) {
            install(WebSockets)
            routing {
                get("/events") {
                    call.respondText(
                        "data: first\n\nid: 7\nevent: tick\ndata: second\n\n",
                        ContentType.Text.EventStream
                    )
                }
                webSocket("/socket") {
                    send(Frame.Text("hello"))
                    for (frame in incoming) {
                        if (frame is Frame.Text) send(Frame.Text("echo:" + frame.readText()))
                    }
                }
            }
        }.also { it.start(wait = false) }
        port = runBlocking { server!!.engine.resolvedConnectors().first().port }
    }

    private fun call(vararg args: Pair<String, String>): ToolResult =
        runBlocking { tool.invoke(ToolArgs(mapOf(*args)), context) }

    private fun ToolResult.data(): JsonObject = JsonObject(
        (this as ToolResult.Success).data.mapValues { (_, value) ->
            when (value) {
                null -> kotlinx.serialization.json.JsonNull
                is kotlinx.serialization.json.JsonElement -> value
                is Number -> JsonPrimitive(value)
                is Boolean -> JsonPrimitive(value)
                else -> JsonPrimitive(value.toString())
            }
        }
    )

    private fun connectSocket(channel: String = "echo"): ToolResult = call(
        "op" to "ws",
        "url" to "ws://127.0.0.1:$port/socket",
        "allow_cleartext" to "true",
        "channel" to channel,
        "connect_timeout_ms" to "4000",
    )

    /** Polls `read` until the channel has buffered something (the reader is asynchronous). */
    private fun readUntil(channel: String, needle: String, attempts: Int = 40): JsonObject {
        repeat(attempts) {
            val result = call("op" to "read", "channel" to channel)
            assertTrue("read failed: $result", result is ToolResult.Success)
            val data = result.data()
            if (data["events_json"]?.jsonPrimitive?.content?.contains(needle) == true) return data
            Thread.sleep(50)
        }
        throw AssertionError("'$needle' never arrived on channel '$channel'")
    }

    // ------------------------------------------------------------------ policy

    private fun privateHost() = listOf(InetAddress.getByName("192.168.1.20"))
    private fun publicHost() = listOf(InetAddress.getByName("8.8.8.8"))

    @Test
    fun devBuildMayReachAnyCleartextHost() {
        val endpoint = RealtimeEndpoint.parse("ws://example.com/live")!!
        assertNull(
            RealtimeUrlPolicy.refusal(endpoint, isProd = false, allowCleartext = false, resolve = { publicHost() })
        )
    }

    @Test
    fun prodBuildNeedsTheCleartextOptIn() {
        val endpoint = RealtimeEndpoint.parse("ws://192.168.1.20:8080/stream")!!
        val refusal = RealtimeUrlPolicy.refusal(endpoint, isProd = true, allowCleartext = false) { privateHost() }
        assertTrue("prod must name the opt-in: $refusal", refusal!!.contains("allow_cleartext"))
    }

    @Test
    fun prodBuildAllowsLanAndRefusesPublicHosts() {
        val lan = RealtimeEndpoint.parse("ws://192.168.1.20:8080/stream")!!
        assertNull(RealtimeUrlPolicy.refusal(lan, isProd = true, allowCleartext = true) { privateHost() })

        val internet = RealtimeEndpoint.parse("ws://example.com/live")!!
        val refusal = RealtimeUrlPolicy.refusal(internet, isProd = true, allowCleartext = true) { publicHost() }
        assertTrue("a public host must be refused: $refusal", refusal!!.contains("LAN/loopback"))
    }

    @Test
    fun onePublicAddressIsEnoughToRefuseADnsRebind() {
        val endpoint = RealtimeEndpoint.parse("ws://rebind.example/live")!!
        val mixed = listOf(InetAddress.getByName("192.168.1.20"), InetAddress.getByName("8.8.8.8"))
        val refusal = RealtimeUrlPolicy.refusal(endpoint, isProd = true, allowCleartext = true) { mixed }
        assertTrue("a mixed answer must be refused: $refusal", refusal!!.contains("LAN/loopback"))
    }

    @Test
    fun secureSchemesAreAlwaysAllowed() {
        listOf("wss://example.com/live", "https://example.com/events").forEach { raw ->
            val endpoint = RealtimeEndpoint.parse(raw)!!
            assertNull(RealtimeUrlPolicy.refusal(endpoint, isProd = true, allowCleartext = false) { publicHost() })
        }
    }

    @Test
    fun lanAddressClassification() {
        listOf("127.0.0.1", "10.2.3.4", "172.16.0.9", "192.168.0.5", "169.254.1.1", "::1", "fd00::1")
            .forEach { assertTrue("$it must be LAN", RealtimeUrlPolicy.isLanAddress(InetAddress.getByName(it))) }
        listOf("8.8.8.8", "172.32.0.1", "1.1.1.1")
            .forEach { assertFalse("$it must not be LAN", RealtimeUrlPolicy.isLanAddress(InetAddress.getByName(it))) }
    }

    @Test
    fun unsupportedSchemeIsNotAnEndpoint() {
        assertNull(RealtimeEndpoint.parse("file:///etc/passwd"))
        assertNull(RealtimeEndpoint.parse("ftp://example.com/x"))
        assertNull(RealtimeEndpoint.parse(""))
    }

    // ------------------------------------------------------------------ round trips

    @Test
    fun websocketConnectsSendsAndReadsThroughTheSharedChannel() {
        startServer()
        val opened = connectSocket()
        assertTrue("connect failed: $opened", opened is ToolResult.Success)
        assertEquals("CONNECTED", opened.data()["connection_state"]?.jsonPrimitive?.content)
        assertEquals("ws", opened.data()["transport"]?.jsonPrimitive?.content)

        val greeting = readUntil("echo", "hello")
        assertTrue(greeting["count"]!!.jsonPrimitive.content.toInt() >= 1)

        val sent = call("op" to "send", "channel" to "echo", "message" to "ping")
        assertTrue("send failed: $sent", sent is ToolResult.Success)
        readUntil("echo", "echo:ping")

        val closed = call("op" to "disconnect", "channel" to "echo")
        assertEquals("DISCONNECTED", closed.data()["connection_state"]?.jsonPrimitive?.content)
        assertFalse(
            "send after disconnect must fail",
            call("op" to "send", "channel" to "echo", "message" to "x") is ToolResult.Success
        )
    }

    @Test
    fun sseCollectsEventsWithIdsAndRefusesSend() {
        startServer()
        val opened = call(
            "op" to "connect",
            "protocol" to "sse",
            "url" to "http://127.0.0.1:$port/events",
            "allow_cleartext" to "true",
            "channel" to "ticker",
            "connect_timeout_ms" to "4000",
        )
        assertTrue("connect failed: $opened", opened is ToolResult.Success)
        assertEquals("sse", opened.data()["transport"]?.jsonPrimitive?.content)

        val data = readUntil("ticker", "second")
        val events: JsonArray = Json.parseToJsonElement(data["events_json"]!!.jsonPrimitive.content).jsonArray
        assertEquals("first", events[0].jsonObject["data"]?.jsonPrimitive?.content)
        assertEquals("tick", events[1].jsonObject["event"]?.jsonPrimitive?.content)
        assertEquals("7", events[1].jsonObject["id"]?.jsonPrimitive?.content)

        val send = call("op" to "send", "channel" to "ticker", "message" to "x")
        assertTrue("an SSE stream is read-only", send is ToolResult.Failed)
        assertTrue((send as ToolResult.Failed).message.contains("websocket-only"))
    }

    @Test
    fun streamPushesTheConfiguredVariables() {
        startServer()
        val opened = call(
            "op" to "connect",
            "protocol" to "sse",
            "url" to "http://127.0.0.1:$port/events",
            "allow_cleartext" to "true",
            "channel" to "pushed",
            "message_var" to "user.realtime_last_message",
            "status_var" to "user.realtime_status",
            "connect_timeout_ms" to "4000",
        )
        assertTrue("connect failed: $opened", opened is ToolResult.Success)
        readUntil("pushed", "second")
        val message = EngineStateBridge.getVariable("user.realtime_last_message")
        assertTrue("message_var was not pushed: $message", message is DivVariableValue.Str)
        assertEquals("second", (message as DivVariableValue.Str).value)
        val status = (EngineStateBridge.getVariable("user.realtime_status") as? DivVariableValue.Str)?.value
        assertTrue("status_var was not pushed: $status", status in setOf("CONNECTED", "CLOSED"))
        EngineStateBridge.clear()
    }

    @Test
    fun statusReportsTheChannelAndClearAllDropsIt() {
        startServer()
        connectSocket("listed")
        val status = call("op" to "status", "channel" to "listed").data()
        assertEquals("CONNECTED", status["connection_state"]?.jsonPrimitive?.content)
        assertEquals("ws", status["transport"]?.jsonPrimitive?.content)
        assertTrue(status["channels"]?.jsonPrimitive?.content?.contains("listed") == true)

        tool.disconnectWorkspace("realtime_test")
        val after = call("op" to "status", "channel" to "listed").data()
        assertEquals("DISCONNECTED", after["connection_state"]?.jsonPrimitive?.content)
        assertEquals("0", after["channel_count"]?.jsonPrimitive?.content)
    }

    @Test
    fun connectToAClosedPortFailsInsteadOfPretending() {
        val result = call(
            "op" to "ws",
            "url" to "ws://127.0.0.1:1/stream",
            "allow_cleartext" to "true",
            "channel" to "dead",
            "connect_timeout_ms" to "1500",
        )
        assertTrue("connect to a dead socket must fail: $result", result is ToolResult.Failed)
        assertTrue((result as ToolResult.Failed).message.contains("could not open"))
        assertEquals(
            "DISCONNECTED",
            call("op" to "status", "channel" to "dead").data()["connection_state"]?.jsonPrimitive?.content
        )
    }
}
