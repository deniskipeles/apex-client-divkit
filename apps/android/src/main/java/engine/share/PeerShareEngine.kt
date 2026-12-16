package engine.share

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.SoftApConfiguration
import android.net.wifi.SupplicantState
import android.net.wifi.WifiConfiguration
import android.net.wifi.WifiManager
import android.net.wifi.WifiNetworkSpecifier
import android.net.wifi.p2p.WifiP2pGroup
import android.net.wifi.p2p.WifiP2pManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.example.enginehost.DeviceIdentity
import engine.tools.impl.RealtimeUrlPolicy
import engine.workspace.WorkspaceAccessPolicy
import engine.workspace.WorkspaceRepository
import engine.workspace.WorkspaceSharePackager
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.call
import io.ktor.server.cio.CIO as ServerCIO
import io.ktor.server.engine.EmbeddedServer
import io.ktor.server.engine.embeddedServer
import io.ktor.server.request.receiveText
import io.ktor.server.response.respondBytes
import io.ktor.server.response.respondText
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.routing
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.net.URL
import javax.net.SocketFactory
import kotlin.coroutines.resume

/** `GET /share/meta` — what the receiver reads before pulling the bytes. */
data class ShareMeta(
    val proto: String,
    val workspaceId: String,
    val title: String,
    val versionLabel: String,
    val sizeBytes: Long,
    val sha256: String,
    val restricted: Boolean
) {
    fun encode(): String = buildJsonObject {
        put("proto", JsonPrimitive(proto))
        put("workspaceId", JsonPrimitive(workspaceId))
        put("title", JsonPrimitive(title))
        put("versionLabel", JsonPrimitive(versionLabel))
        put("sizeBytes", JsonPrimitive(sizeBytes))
        put("sha256", JsonPrimitive(sha256))
        put("restricted", JsonPrimitive(restricted))
    }.toString()

    companion object {
        fun parse(text: String): ShareMeta? = runCatching {
            val json = Json.parseToJsonElement(text).jsonObject
            ShareMeta(
                proto = json.str("proto") ?: PeerShareEngine.PROTO,
                workspaceId = json.str("workspaceId").orEmpty(),
                title = json.str("title").orEmpty(),
                versionLabel = json.str("versionLabel").orEmpty(),
                sizeBytes = json.str("sizeBytes")?.toLongOrNull() ?: 0L,
                sha256 = json.str("sha256").orEmpty(),
                restricted = json.str("restricted")?.toBooleanStrictOrNull() ?: false
            )
        }.getOrNull()
    }
}

/** The JSON a sender renders as a QR and a receiver scans. */
data class ShareQr(
    val url: String,
    val sha256: String,
    val workspaceId: String,
    val title: String = "",
    val versionLabel: String = "",
    val ssid: String? = null,
    val psk: String? = null,
    val sec: String? = null
) {
    fun encode(): String = buildJsonObject {
        put("proto", JsonPrimitive(PeerShareEngine.PROTO))
        put("url", JsonPrimitive(url))
        put("sha256", JsonPrimitive(sha256))
        put("workspaceId", JsonPrimitive(workspaceId))
        put("title", JsonPrimitive(title))
        put("version", JsonPrimitive(versionLabel))
        ssid?.let { put("ssid", JsonPrimitive(it)) }
        psk?.let { put("psk", JsonPrimitive(it)) }
        sec?.let { put("sec", JsonPrimitive(it)) }
    }.toString()

    companion object {
        fun parse(text: String): ShareQr? = runCatching {
            val json = Json.parseToJsonElement(text).jsonObject
            if (json.str("proto") != PeerShareEngine.PROTO) return null
            val url = json.str("url")?.takeIf { it.startsWith("http") } ?: return null
            val workspaceId = json.str("workspaceId")?.takeIf { it.isNotBlank() } ?: return null
            val sha256 = json.str("sha256")?.takeIf { it.isNotBlank() } ?: return null
            ShareQr(
                url = url,
                sha256 = sha256,
                workspaceId = workspaceId,
                title = json.str("title").orEmpty(),
                versionLabel = json.str("version").orEmpty(),
                ssid = json.str("ssid")?.takeIf { it.isNotBlank() },
                psk = json.str("psk")?.takeIf { it.isNotBlank() },
                sec = (json.str("sec") ?: json.str("security"))?.takeIf { it.isNotBlank() }
            )
        }.getOrNull()
    }
}

/**
 * The peer-to-peer transport plane: a Ktor CIO server on the sender, NSD for shared-LAN
 * discovery, a LocalOnlyHotspot (or Wi-Fi Direct group) for the offline path, and a bound
 * Wi-Fi network on the receiver.
 *
 * The engine owns no workspace semantics — it serves the signed bytes
 * [WorkspaceSharePackager.loadShareableBin] found and hands whatever arrives back to the same
 * verifier, so a bounce never touches `workspace_updates/`.
 */
object PeerShareEngine {

    const val PROTO = "apex-p2p/1"
    const val SERVICE_TYPE = "_apexws._tcp."
    const val DEFAULT_PORT = 8089
    private const val CONNECT_TIMEOUT_MS = 25_000L
    private const val HOTSPOT_LOOKUP_ATTEMPTS = 25
    private const val HOTSPOT_LOOKUP_DELAY_MS = 100L
    private val IGNORED_IFACE =
        Regex("^(lo|rmnet.*|ccmni.*|tun.*|tap.*|ppp.*|dummy.*|v4-.*)$", RegexOption.IGNORE_CASE)
    private val AP_IFACE =
        Regex("^(ap|swlan|softap|wlan[1-9]|p2p).*", RegexOption.IGNORE_CASE)

    enum class Mode { IDLE, SENDING, DISCOVERING }

    data class Sender(
        val id: String,
        val title: String,
        val versionLabel: String,
        val url: String,
        val sha256: String,
        val restricted: Boolean,
        val serviceName: String
    )

    data class State(
        val mode: Mode = Mode.IDLE,
        val serverUrl: String? = null,
        val qrJson: String? = null,
        val senders: List<Sender> = emptyList(),
        val status: String = "",
        val lastBounce: String? = null,
        val ssid: String? = null
    )

    private data class Ipv4Address(val interfaceName: String, val address: String)
    private data class WifiDirectGroup(
        val ssid: String?,
        val psk: String?,
        val ownerIp: String?,
        val sec: String = "wpa2"
    )
    private data class HotspotCredentials(val ssid: String, val psk: String?, val sec: String)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var appContext: Context? = null
    private var server: EmbeddedServer<*, *>? = null
    private var nsdManager: NsdManager? = null
    private var registration: NsdManager.RegistrationListener? = null
    private var discovery: NsdManager.DiscoveryListener? = null
    /** `WifiManager.LocalOnlyHotspotReservation` (API 26) held as [AutoCloseable]. */
    private var hotspot: AutoCloseable? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var hotspotGatewayIp: String? = null
    private var boundNetwork: Network? = null
    private var p2pManager: WifiP2pManager? = null
    private var p2pChannel: WifiP2pManager.Channel? = null
    private val serverMutex = Mutex()

    private val _state = MutableStateFlow(State())
    val stateFlow: StateFlow<State> = _state.asStateFlow()

    fun state(): State = _state.value

    private fun update(block: (State) -> State) {
        _state.value = block(_state.value)
    }

    // ---- send -------------------------------------------------------------------------

    /**
     * Starts the HTTP endpoints and picks a reachable transport automatically: the offline
     * hotspot first, then the active Wi-Fi LAN, then a Wi-Fi Direct group. [pkg] is already
     * the signed `.bin`; this function never rewrites it.
     */
    fun startSend(
        context: Context,
        pkg: WorkspaceSharePackager.Package,
        onBounce: ((String) -> Unit)? = null
    ) {
        stopSend(stopServer = false)
        val app = context.applicationContext
        appContext = app
        val meta = ShareMeta(
            proto = PROTO,
            workspaceId = pkg.id,
            title = pkg.title,
            versionLabel = pkg.versionLabel,
            sizeBytes = pkg.bytes.size.toLong(),
            sha256 = pkg.sha256,
            restricted = pkg.restricted
        )
        scope.launch {
            val port = runCatching {
                serverMutex.withLock {
                    stopServerLocked()
                    startServer(meta, pkg.bytes, onBounce)
                }
            }.getOrElse { error ->
                update {
                    it.copy(
                        status = "Could not start the share server: " +
                            (error.message ?: error::class.java.simpleName)
                    )
                }
                return@launch
            }
            update { it.copy(status = "Sharing ${pkg.title}…") }

            val beforeIps = allSiteLocalIpv4().map { it.second }.toSet()
            var ssid: String? = null
            var psk: String? = null
            var sec: String? = null
            var base: String? = null

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val credentials = runCatching { awaitHotspot(app) }.getOrNull()
                if (credentials != null) {
                    ssid = credentials.ssid
                    psk = credentials.psk
                    sec = credentials.sec
                    val hotspotIp = resolveHotspotIpv4(beforeIps)
                    if (hotspotIp != null) {
                        base = "http://$hotspotIp:$port"
                    } else {
                        update { it.copy(status = "Hotspot started, but its IPv4 address was not found") }
                    }
                }
            }

            if (base == null) {
                runCatching { hotspot?.close() }
                hotspot = null
                ssid = null
                psk = null
                sec = null
                val lanIp = localIpv4()
                if (lanIp != null) {
                    base = "http://$lanIp:$port"
                    registerService(app, port, meta)
                }
            }

            if (base == null) {
                val group = runCatching { awaitWifiDirect(app) }.getOrNull()
                if (group?.ownerIp != null) {
                    ssid = group.ssid
                    psk = group.psk
                    sec = group.sec
                    base = "http://${group.ownerIp}:$port"
                }
            }

            if (base == null) {
                update { it.copy(status = "No reachable Wi-Fi address for this share") }
                return@launch
            }

            val binUrl = "$base/share/workspace.bin"
            val qr = ShareQr(
                url = binUrl,
                sha256 = pkg.sha256,
                workspaceId = pkg.id,
                title = pkg.title,
                versionLabel = pkg.versionLabel,
                ssid = ssid,
                psk = psk,
                sec = sec
            )
            update {
                it.copy(
                    mode = Mode.SENDING,
                    serverUrl = base,
                    qrJson = qr.encode(),
                    ssid = ssid,
                    status = when {
                        ssid != null -> "Hotspot $ssid is serving ${pkg.title}"
                        else -> "Serving ${pkg.title} at $binUrl"
                    }
                )
            }
        }
    }

    private fun startServer(
        meta: ShareMeta,
        bytes: ByteArray,
        onBounce: ((String) -> Unit)?
    ): Int {
        var started: EmbeddedServer<*, *>? = null
        for (candidate in listOf(DEFAULT_PORT, 0)) {
            val engine = embeddedServer(ServerCIO, port = candidate, host = "0.0.0.0") {
                routing {
                    get("/share/meta") {
                        call.respondText(meta.encode(), ContentType.Application.Json)
                    }
                    get("/share/workspace.bin") {
                        call.respondBytes(bytes, ContentType.Application.OctetStream)
                        update { it.copy(status = "Sent ${meta.title} ✓") }
                    }
                    post("/share/bounce") {
                        val reason = runCatching { call.receiveText() }.getOrDefault("receiver bounced")
                        update { it.copy(lastBounce = "Receiver bounced: $reason") }
                        onBounce?.invoke(reason)
                        call.respondText(
                            """{"status":"recorded"}""",
                            ContentType.Application.Json,
                            HttpStatusCode.OK
                        )
                    }
                }
            }
            val ok = runCatching {
                engine.start(wait = false)
                true
            }.getOrDefault(false)
            if (ok) {
                started = engine
                break
            }
            runCatching { engine.stop(0, 0) }
        }
        server = started ?: error("could not bind a share port")
        return runBlocking {
            runCatching {
                server?.engine?.resolvedConnectors()?.firstOrNull()?.port
            }.getOrNull()
        } ?: DEFAULT_PORT
    }

    private fun registerService(context: Context, port: Int, meta: ShareMeta) {
        val manager = context.getSystemService(Context.NSD_SERVICE) as? NsdManager ?: return
        nsdManager = manager
        val info = NsdServiceInfo().apply {
            serviceName = "Apex ${meta.workspaceId}"
            serviceType = SERVICE_TYPE
            setPort(port)
            setAttribute("id", meta.workspaceId)
            setAttribute("title", meta.title)
            setAttribute("ver", meta.versionLabel)
            setAttribute("sha", meta.sha256)
            setAttribute("restricted", if (meta.restricted) "1" else "0")
        }
        val listener = object : NsdManager.RegistrationListener {
            override fun onServiceRegistered(serviceInfo: NsdServiceInfo) {
                update { it.copy(status = "Advertised ${serviceInfo.serviceName}") }
            }

            override fun onRegistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                update { it.copy(status = "NSD registration failed ($errorCode)") }
            }

            override fun onServiceUnregistered(serviceInfo: NsdServiceInfo) = Unit

            override fun onUnregistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) = Unit
        }
        registration = listener
        runCatching { manager.registerService(info, NsdManager.PROTOCOL_DNS_SD, listener) }
    }

    // ---- receive ----------------------------------------------------------------------

    fun startDiscovery(context: Context) {
        stopSend()
        val app = context.applicationContext
        appContext = app
        val manager = app.getSystemService(Context.NSD_SERVICE) as? NsdManager ?: run {
            update { it.copy(status = "NSD is not available on this device") }
            return
        }
        nsdManager = manager
        val listener = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) {
                update { it.copy(mode = Mode.DISCOVERING, status = "Looking for nearby senders…") }
            }

            override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                if (serviceInfo.serviceType == SERVICE_TYPE) resolveSender(manager, serviceInfo)
            }

            override fun onServiceLost(serviceInfo: NsdServiceInfo) {
                update { current ->
                    current.copy(senders = current.senders.filterNot { it.serviceName == serviceInfo.serviceName })
                }
            }

            override fun onDiscoveryStopped(serviceType: String) {
                update { it.copy(status = "Discovery stopped") }
            }

            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
                update { it.copy(status = "Discovery failed ($errorCode)") }
            }

            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) = Unit
        }
        discovery = listener
        runCatching { manager.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener) }
    }

    @Suppress("DEPRECATION")
    private fun resolveSender(manager: NsdManager, info: NsdServiceInfo) {
        runCatching {
            manager.resolveService(info, object : NsdManager.ResolveListener {
                override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) = Unit

                override fun onServiceResolved(resolved: NsdServiceInfo) {
                    val host = resolved.host?.hostAddress ?: return
                    val attributes = resolved.attributes.orEmpty()
                    fun attribute(key: String): String? =
                        attributes[key]?.toString(Charsets.UTF_8)?.takeIf { it.isNotBlank() }
                    val sender = Sender(
                        id = attribute("id") ?: resolved.serviceName,
                        title = attribute("title") ?: resolved.serviceName,
                        versionLabel = attribute("ver").orEmpty(),
                        url = "http://$host:${resolved.port}/share/workspace.bin",
                        sha256 = attribute("sha").orEmpty(),
                        restricted = attribute("restricted") == "1",
                        serviceName = resolved.serviceName
                    )
                    update { current ->
                        current.copy(senders = (current.senders.filterNot { it.url == sender.url } + sender))
                    }
                }
            })
        }
    }

    /** Pulls a discovered sender's bytes and verifies them. */
    fun receiveFromSender(context: Context, sender: Sender, onDone: (WorkspaceSharePackager.Verdict) -> Unit) {
        appContext = context.applicationContext
        scope.launch {
            onDone(fetchAndVerify(context.applicationContext, sender.url, sender.sha256))
        }
    }

    /** Joins the QR's hotspot (when it carries one), then pulls and verifies its bytes. */
    fun receiveFromQr(context: Context, qr: ShareQr, onDone: (WorkspaceSharePackager.Verdict) -> Unit) {
        val app = context.applicationContext
        appContext = app
        scope.launch {
            update { it.copy(status = "Connecting to ${qr.ssid ?: qr.url}…") }
            try {
                if (!qr.ssid.isNullOrBlank()) {
                    val joined = runCatching {
                        joinHotspot(app, qr.ssid, qr.psk.orEmpty(), qr.sec)
                    }.getOrDefault(false)
                    if (!joined) {
                        onDone(
                            WorkspaceSharePackager.Verdict.Bounced(
                                "Rejected: could not join the sender's hotspot (SSID: ${qr.ssid})",
                                "NO_NETWORK",
                                400
                            )
                        )
                        return@launch
                    }
                }
                onDone(fetchAndVerify(app, qr.url, qr.sha256))
            } finally {
                releaseNetwork()
            }
        }
    }

    private suspend fun fetchAndVerify(
        context: Context,
        url: String,
        expectedSha: String
    ): WorkspaceSharePackager.Verdict {
        var targetUrl = url
        update { it.copy(status = "Downloading $url…") }
        val first = runCatching { fetchBytes(targetUrl) }
        val bytes = first.getOrElse { firstError ->
            val gateway = hotspotGatewayIp
            val retryUrl = gateway?.let { gatewayHost ->
                if (gatewayHost == runCatching { URL(url).host }.getOrNull()) {
                    null
                } else {
                    peerUrlWithHost(url, gatewayHost)
                }
            }
            if (retryUrl == null) {
                return WorkspaceSharePackager.Verdict.Bounced(
                    "Rejected: download failed (${firstError.message})",
                    "DOWNLOAD_FAILED",
                    400
                )
            }
            update { it.copy(status = "Retrying via hotspot gateway ${URL(retryUrl).host}…") }
            targetUrl = retryUrl
            runCatching { fetchBytes(targetUrl) }.getOrElse { retryError ->
                return WorkspaceSharePackager.Verdict.Bounced(
                    "Rejected: download failed (${retryError.message})",
                    "DOWNLOAD_FAILED",
                    400
                )
            }
        }
        if (expectedSha.isNotBlank() && !WorkspaceSharePackager.sha256(bytes).equals(expectedSha, true)) {
            notifyBounce(targetUrl, "checksum mismatch")
            return WorkspaceSharePackager.Verdict.Bounced(
                "Rejected: checksum mismatch",
                "BAD_CHECKSUM",
                400
            )
        }
        val verdict = WorkspaceSharePackager.verify(
            bytes = bytes,
            key = WorkspaceRepository.key(),
            appId = DeviceIdentity.appId(),
            watermark = WorkspaceAccessPolicy.watermark(context),
            sourceUrl = targetUrl
        )
        if (verdict is WorkspaceSharePackager.Verdict.Bounced) {
            notifyBounce(targetUrl, verdict.reason)
            update { it.copy(lastBounce = verdict.reason) }
        }
        return verdict
    }

    internal fun peerUrlWithHost(rawUrl: String, host: String): String? = runCatching {
        val parsed = URL(rawUrl)
        val port = if (parsed.port > 0) ":${parsed.port}" else ""
        "http://$host$port${parsed.file.ifEmpty { "/" }}"
    }.getOrNull()

    /** Best-effort report back to the sender's sheet, so its UI says why it bounced. */
    internal suspend fun notifyBounce(binUrl: String, reason: String) {
        val base = binUrl.substringBeforeLast('/')
        withTimeoutOrNull(1_500) {
            runCatching {
                val url = URL("$base/bounce")
                val body = reason.toByteArray(Charsets.UTF_8)
                openLanSocket(url).use { socket ->
                    val out = socket.getOutputStream()
                    out.write(
                        ("POST ${requestPath(url)} HTTP/1.1\r\n" +
                            "Host: ${hostHeader(url)}\r\n" +
                            "Content-Type: text/plain; charset=utf-8\r\n" +
                            "Content-Length: ${body.size}\r\n" +
                            "Connection: close\r\n\r\n").toByteArray(Charsets.US_ASCII)
                    )
                    out.write(body)
                    out.flush()
                    readHttpBody(socket.getInputStream())
                }
            }
        }
    }

    /**
     * A raw socket avoids Android's `NetworkSecurityPolicy` cleartext check, which blocks
     * `HttpURLConnection` to the peer's LAN address in prod. The policy check still limits the
     * socket to loopback/RFC1918/link-local hosts, and the body remains sealed `APXW`.
     */
    private fun openLanSocket(url: URL): Socket {
        require(url.protocol.equals("http", ignoreCase = true)) {
            "Peer share only permits http:// (${url.protocol}://${url.host})"
        }
        val host = url.host
        val port = if (url.port > 0) url.port else 80
        val addresses = InetAddress.getAllByName(host)
        require(addresses.isNotEmpty() && addresses.all { RealtimeUrlPolicy.isLanAddress(it) }) {
            "Peer share only permits local LAN/hotspot addresses ($host)"
        }
        val address = addresses.firstOrNull { it is Inet4Address } ?: addresses.first()
        val factory = boundNetwork?.socketFactory ?: SocketFactory.getDefault()
        return factory.createSocket().apply {
            soTimeout = 30_000
            connect(InetSocketAddress(address, port), 8_000)
        }
    }

    internal fun fetchBytes(rawUrl: String): ByteArray {
        val url = URL(rawUrl)
        openLanSocket(url).use { socket ->
            val out = socket.getOutputStream()
            out.write(
                ("GET ${requestPath(url)} HTTP/1.1\r\n" +
                    "Host: ${hostHeader(url)}\r\n" +
                    "Accept: */*\r\n" +
                    "Connection: close\r\n\r\n").toByteArray(Charsets.US_ASCII)
            )
            out.flush()
            return readHttpBody(socket.getInputStream())
        }
    }

    private fun requestPath(url: URL): String = buildString {
        append(url.path.ifEmpty { "/" })
        if (!url.query.isNullOrEmpty()) append('?').append(url.query)
    }

    private fun hostHeader(url: URL): String =
        if (url.port > 0) "${url.host}:${url.port}" else url.host

    private fun readHttpBody(input: InputStream): ByteArray {
        val status = readAsciiLine(input) ?: throw IOException("empty HTTP response")
        val code = status.split(' ').getOrNull(1)?.toIntOrNull()
            ?: throw IOException("malformed HTTP status: $status")
        val headers = mutableMapOf<String, String>()
        while (true) {
            val line = readAsciiLine(input) ?: break
            if (line.isEmpty()) break
            val colon = line.indexOf(':')
            if (colon > 0) {
                headers[line.substring(0, colon).trim().lowercase()] =
                    line.substring(colon + 1).trim()
            }
        }
        if (code !in 200..299) throw IOException("HTTP $code")
        val chunked = headers["transfer-encoding"]
            ?.split(',')
            ?.any { it.trim().equals("chunked", ignoreCase = true) } == true
        if (chunked) return readChunked(input)
        val length = headers["content-length"]?.toLongOrNull()
        return if (length != null) readExact(input, length) else input.readBytes()
    }

    private fun readChunked(input: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        while (true) {
            val line = readAsciiLine(input) ?: throw IOException("truncated chunked body")
            val size = line.substringBefore(';').trim().toIntOrNull(16)
                ?: throw IOException("bad chunk size: $line")
            if (size == 0) {
                while (true) {
                    val trailer = readAsciiLine(input) ?: break
                    if (trailer.isEmpty()) break
                }
                break
            }
            out.write(readExact(input, size.toLong()))
            val terminator = readAsciiLine(input) ?: throw IOException("truncated chunk")
            if (terminator.isNotEmpty()) throw IOException("malformed chunk terminator")
        }
        return out.toByteArray()
    }

    private fun readExact(input: InputStream, length: Long): ByteArray {
        if (length > Int.MAX_VALUE) throw IOException("HTTP body too large")
        val out = ByteArrayOutputStream(length.toInt())
        val buffer = ByteArray(8192)
        var remaining = length
        while (remaining > 0) {
            val read = input.read(buffer, 0, minOf(buffer.size.toLong(), remaining).toInt())
            if (read < 0) throw IOException("truncated HTTP body")
            out.write(buffer, 0, read)
            remaining -= read
        }
        return out.toByteArray()
    }

    private fun readAsciiLine(input: InputStream): String? {
        val out = ByteArrayOutputStream()
        while (true) {
            val byte = input.read()
            if (byte == -1) {
                return if (out.size() == 0) null else String(out.toByteArray(), Charsets.US_ASCII)
            }
            if (byte == '\n'.code) {
                return String(out.toByteArray(), Charsets.US_ASCII).removeSuffix("\r")
            }
            out.write(byte)
        }
    }

    // ---- transports -------------------------------------------------------------------

    @Suppress("DEPRECATION")
    @androidx.annotation.RequiresApi(Build.VERSION_CODES.O)
    private suspend fun awaitHotspot(context: Context): HotspotCredentials? =
        withTimeoutOrNull(15_000) {
            suspendCancellableCoroutine { cont ->
                val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                if (wifi == null) {
                    if (cont.isActive) cont.resume(null)
                    return@suspendCancellableCoroutine
                }
                val callback = object : WifiManager.LocalOnlyHotspotCallback() {
                    override fun onStarted(reservation: WifiManager.LocalOnlyHotspotReservation) {
                        hotspot = reservation
                        if (!cont.isActive) {
                            runCatching { reservation.close() }
                            if (hotspot === reservation) hotspot = null
                            return
                        }
                        val ssid: String?
                        val psk: String?
                        val sec: String
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                            val cfg = reservation.softApConfiguration
                            ssid = cfg.ssid?.trim()?.removeSurrounding("\"")
                            psk = (cfg.passphrase ?: reservation.wifiConfiguration?.preSharedKey)
                                ?.trim()?.removeSurrounding("\"")
                            sec = when (cfg.securityType) {
                                SoftApConfiguration.SECURITY_TYPE_OPEN -> "open"
                                SoftApConfiguration.SECURITY_TYPE_WPA3_SAE -> "wpa3"
                                else -> "wpa2"
                            }
                        } else {
                            val cfg = reservation.wifiConfiguration
                            ssid = cfg?.SSID?.trim()?.removeSurrounding("\"")
                            psk = cfg?.preSharedKey?.trim()?.removeSurrounding("\"")
                            sec = if (psk.isNullOrBlank()) "open" else "wpa2"
                        }
                        if (ssid.isNullOrBlank() || (sec != "open" && psk.isNullOrBlank())) {
                            runCatching { reservation.close() }
                            if (hotspot === reservation) hotspot = null
                            if (cont.isActive) cont.resume(null)
                        } else if (cont.isActive) {
                            cont.resume(HotspotCredentials(ssid, psk, sec))
                        } else {
                            runCatching { reservation.close() }
                            if (hotspot === reservation) hotspot = null
                        }
                    }

                    override fun onFailed(reason: Int) {
                        if (cont.isActive) cont.resume(null)
                    }

                    override fun onStopped() = Unit
                }
                val started = runCatching {
                    wifi.startLocalOnlyHotspot(callback, Handler(Looper.getMainLooper()))
                    true
                }.getOrDefault(false)
                if (!started && cont.isActive) cont.resume(null)
            }
        }

    private suspend fun awaitWifiDirect(context: Context): WifiDirectGroup? =
        withTimeoutOrNull(15_000) {
            suspendCancellableCoroutine { cont ->
                val manager = context.applicationContext.getSystemService(Context.WIFI_P2P_SERVICE) as? WifiP2pManager
                if (manager == null) {
                    if (cont.isActive) cont.resume(null)
                    return@suspendCancellableCoroutine
                }
                val channel = manager.initialize(context.applicationContext, Looper.getMainLooper(), null)
                p2pManager = manager
                p2pChannel = channel
                manager.createGroup(channel, object : WifiP2pManager.ActionListener {
                    override fun onSuccess() {
                        manager.requestConnectionInfo(channel) { info ->
                            manager.requestGroupInfo(channel) { group: WifiP2pGroup? ->
                                if (cont.isActive) {
                                    val psk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                                        group?.passphrase?.trim()?.removeSurrounding("\"")
                                    } else {
                                        null
                                    }
                                    val ssid = group?.networkName?.trim()?.removeSurrounding("\"")
                                    if (ssid.isNullOrBlank() || psk.isNullOrBlank()) {
                                        cont.resume(null)
                                    } else {
                                        cont.resume(
                                            WifiDirectGroup(
                                                ssid = ssid,
                                                psk = psk,
                                                ownerIp = info?.groupOwnerAddress?.hostAddress
                                            )
                                        )
                                    }
                                }
                            }
                        }
                    }

                    override fun onFailure(reason: Int) {
                        if (cont.isActive) cont.resume(null)
                    }
                })
            }
        }

    private suspend fun joinHotspot(context: Context, ssid: String, psk: String, sec: String?): Boolean {
        val security = sec?.lowercase() ?: if (psk.isBlank()) "open" else "wpa2"
        if (security != "open" && psk.isBlank()) return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            withTimeoutOrNull(CONNECT_TIMEOUT_MS) {
                requestWifiNetwork(context, ssid, psk, security)
            } ?: false
        } else {
            legacyWifiNetwork(context, ssid, psk)
        }
    }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.Q)
    private suspend fun requestWifiNetwork(
        context: Context,
        ssid: String,
        psk: String,
        sec: String
    ): Boolean =
        suspendCancellableCoroutine { cont ->
            if (sec != "open" && psk.isBlank()) {
                if (cont.isActive) cont.resume(false)
                return@suspendCancellableCoroutine
            }
            val manager = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE)
                as? ConnectivityManager
            if (manager == null) {
                if (cont.isActive) cont.resume(false)
                return@suspendCancellableCoroutine
            }
            networkCallback?.let { runCatching { manager.unregisterNetworkCallback(it) } }
            networkCallback = null
            hotspotGatewayIp = null
            val specifier = WifiNetworkSpecifier.Builder()
                .setSsid(ssid)
                .apply {
                    if (psk.isNotBlank()) {
                        if (sec.equals("wpa3", ignoreCase = true)) {
                            setWpa3Passphrase(psk)
                        } else {
                            setWpa2Passphrase(psk)
                        }
                    }
                }
                .build()
            val request = NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .setNetworkSpecifier(specifier)
                .build()
            val callback = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    manager.bindProcessToNetwork(network)
                    boundNetwork = network
                }

                override fun onLinkPropertiesChanged(network: Network, linkProperties: LinkProperties) {
                    if (boundNetwork != network) return
                    val hasIpv4 = linkProperties.linkAddresses.any { it.address is Inet4Address }
                    if (!hasIpv4) return
                    val gateway = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        linkProperties.dhcpServerAddress?.hostAddress
                    } else {
                        null
                    } ?: linkProperties.routes
                        .firstOrNull { it.isDefaultRoute && it.gateway is Inet4Address }
                        ?.gateway?.hostAddress
                    hotspotGatewayIp = gateway
                    if (cont.isActive) cont.resume(true)
                }

                override fun onUnavailable() {
                    if (cont.isActive) cont.resume(false)
                }

                override fun onLost(network: Network) {
                    if (boundNetwork == network) {
                        manager.bindProcessToNetwork(null)
                        boundNetwork = null
                        hotspotGatewayIp = null
                    }
                }
            }
            networkCallback = callback
            cont.invokeOnCancellation {
                runCatching { manager.unregisterNetworkCallback(callback) }
            }
            val requested = runCatching {
                manager.requestNetwork(request, callback, CONNECT_TIMEOUT_MS.toInt())
                true
            }.getOrDefault(false)
            if (!requested && cont.isActive) cont.resume(false)
        }

    @Suppress("DEPRECATION")
    private suspend fun legacyWifiNetwork(context: Context, ssid: String, psk: String): Boolean {
        val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            ?: return false
        val open = psk.isBlank()
        val configuration = WifiConfiguration().apply {
            SSID = "\"$ssid\""
            if (!open) preSharedKey = "\"$psk\""
            allowedKeyManagement.set(
                if (open) WifiConfiguration.KeyMgmt.NONE else WifiConfiguration.KeyMgmt.WPA_PSK
            )
        }
        val netId = wifi.addNetwork(configuration)
        if (netId == -1) return false
        wifi.disconnect()
        val enabled = wifi.enableNetwork(netId, true)
        wifi.reconnect()
        if (!enabled) return false
        return withTimeoutOrNull(15_000) {
            repeat(60) {
                val info = runCatching { wifi.connectionInfo }.getOrNull()
                val current = info?.ssid?.trim()?.removeSurrounding("\"")
                if (current == ssid && info?.supplicantState == SupplicantState.COMPLETED) {
                    return@withTimeoutOrNull true
                }
                delay(250)
            }
            false
        } ?: false
    }

    // ---- teardown ---------------------------------------------------------------------

    fun stopSend(stopServer: Boolean = true) {
        if (stopServer) {
            scope.launch { serverMutex.withLock { stopServerLocked() } }
        }
        runCatching { nsdManager?.let { manager -> registration?.let { manager.unregisterService(it) } } }
        registration = null
        runCatching { hotspot?.close() }
        hotspot = null
        runCatching { p2pManager?.removeGroup(p2pChannel, null) }
        p2pManager = null
        p2pChannel = null
        releaseNetwork()
        update {
            it.copy(
                mode = if (it.mode == Mode.DISCOVERING) Mode.DISCOVERING else Mode.IDLE,
                serverUrl = null,
                qrJson = null,
                ssid = null
            )
        }
    }

    /** Stops the Ktor server on an IO thread, serialised with [startSend]'s startup. */
    private suspend fun stopServerLocked() {
        val running = server
        server = null
        if (running != null) {
            withContext(Dispatchers.IO) { runCatching { running.stop(200, 800) } }
        }
    }

    fun stopDiscovery() {
        runCatching { nsdManager?.let { manager -> discovery?.let { manager.stopServiceDiscovery(it) } } }
        discovery = null
        update { it.copy(mode = if (it.mode == Mode.SENDING) Mode.SENDING else Mode.IDLE, senders = emptyList()) }
    }

    fun stop() {
        stopSend()
        stopDiscovery()
        releaseNetwork()
        update { State() }
    }

    private fun releaseNetwork() {
        val context = appContext ?: return
        val manager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        networkCallback?.let { callback ->
            runCatching { manager?.unregisterNetworkCallback(callback) }
        }
        networkCallback = null
        runCatching { manager?.bindProcessToNetwork(null) }
        boundNetwork = null
        hotspotGatewayIp = null
    }

    // ---- helpers ----------------------------------------------------------------------

    private fun localIpv4(): String? = allSiteLocalIpv4().firstOrNull()?.second

    private suspend fun resolveHotspotIpv4(before: Set<String>): String? {
        repeat(HOTSPOT_LOOKUP_ATTEMPTS) {
            selectHotspotIpv4(allSiteLocalIpv4(), before)?.let { return it }
            delay(HOTSPOT_LOOKUP_DELAY_MS)
        }
        return null
    }

    internal fun selectHotspotIpv4(
        candidates: List<Pair<String, String>>,
        before: Set<String>
    ): String? {
        val eligible = candidates.filterNot { IGNORED_IFACE.matches(it.first) }
        eligible.firstOrNull { (name, ip) -> ip !in before && AP_IFACE.matches(name) }
            ?.let { return it.second }
        eligible.firstOrNull { (_, ip) -> ip !in before }
            ?.let { return it.second }
        eligible.firstOrNull { (name, ip) -> AP_IFACE.matches(name) && ip.endsWith(".1") }
            ?.let { return it.second }
        return null
    }

    private fun allSiteLocalIpv4(): List<Pair<String, String>> = ipv4Addresses()
        .map { it.interfaceName to it.address }

    private fun ipv4Addresses(): List<Ipv4Address> = runCatching {
        NetworkInterface.getNetworkInterfaces()
            .toList()
            .filter {
                it.isUp &&
                    !it.isLoopback &&
                    !it.isPointToPoint &&
                    !IGNORED_IFACE.matches(it.name)
            }
            .flatMap { network ->
                network.inetAddresses.toList()
                    .filterIsInstance<Inet4Address>()
                    .filter { it.isSiteLocalAddress && !it.isLoopbackAddress }
                    .mapNotNull { address ->
                        address.hostAddress?.let { Ipv4Address(network.name, it) }
                    }
            }
    }.getOrDefault(emptyList())
}

private fun JsonObject.str(key: String): String? =
    (this[key] as? JsonPrimitive)?.contentOrNull
