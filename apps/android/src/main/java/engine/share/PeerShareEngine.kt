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
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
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
import java.net.NoRouteToHostException
import java.net.Socket
import java.net.SocketException
import java.net.URL
import java.util.concurrent.atomic.AtomicLong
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
    val sec: String? = null,
    /** Router-LAN address, so a failed hotspot join can fall back to the shared Wi-Fi. */
    val lanUrl: String? = null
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
        lanUrl?.let { put("lanUrl", JsonPrimitive(it)) }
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
                sec = (json.str("sec") ?: json.str("security"))?.takeIf { it.isNotBlank() },
                lanUrl = json.str("lanUrl")?.takeIf { it.startsWith("http") }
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
    /** Scan → system "Connect to device?" prompt → user tap → DHCP can take tens of seconds. */
    private const val CONNECT_TIMEOUT_MS = 45_000L
    private const val SOCKET_CONNECT_TIMEOUT_MS = 8_000
    private const val HOTSPOT_LOOKUP_ATTEMPTS = 50
    private const val HOTSPOT_LOOKUP_DELAY_MS = 100L
    private const val FETCH_ATTEMPTS = 4
    private const val FETCH_RETRY_DELAY_MS = 400L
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

    /** Joining the sender's hotspot either yields a bound network or an actionable reason. */
    private sealed class JoinOutcome {
        data object Connected : JoinOutcome()
        data class Failed(val reason: String, val code: String = "NO_NETWORK") : JoinOutcome()
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var appContext: Context? = null
    private var server: EmbeddedServer<*, *>? = null
    private var nsdManager: NsdManager? = null
    private var registration: NsdManager.RegistrationListener? = null
    private var discovery: NsdManager.DiscoveryListener? = null
    /** `WifiManager.LocalOnlyHotspotReservation` (API 26) held as [AutoCloseable]. */
    private var hotspot: AutoCloseable? = null

    @Volatile
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    @Volatile
    private var hotspotGatewayIp: String? = null

    @Volatile
    private var hotspotLocalIp: String? = null

    @Volatile
    private var boundNetwork: Network? = null
    private var p2pManager: WifiP2pManager? = null
    private var p2pChannel: WifiP2pManager.Channel? = null
    private val serverMutex = Mutex()

    /** Bumped by [startSend]/[stopSend]; a stale sender job bails at its next checkpoint. */
    private val sendGeneration = AtomicLong(0)
    private var sendJob: Job? = null
    private var stopJob: Job? = null

    /** Bumped by every receive attempt, so an abandoned attempt's cleanup cannot unbind a newer one. */
    private val receiveGeneration = AtomicLong(0)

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
     *
     * Every start owns a generation, and the previous sender job is joined before the new one
     * touches the server, so a teardown can never kill the server a later start brought up.
     */
    fun startSend(
        context: Context,
        pkg: WorkspaceSharePackager.Package,
        onBounce: ((String) -> Unit)? = null
    ) {
        val app = context.applicationContext
        appContext = app
        val generation = sendGeneration.incrementAndGet()
        val previous = sendJob
        val meta = ShareMeta(
            proto = PROTO,
            workspaceId = pkg.id,
            title = pkg.title,
            versionLabel = pkg.versionLabel,
            sizeBytes = pkg.bytes.size.toLong(),
            sha256 = pkg.sha256,
            restricted = pkg.restricted
        )
        sendJob = scope.launch {
            previous?.cancelAndJoin()
            stopJob?.join()
            teardownSenderTransports()
            val port = runCatchingCancellable {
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
            if (generation != sendGeneration.get()) return@launch
            update { it.copy(status = "Sharing ${pkg.title}…") }

            val beforeIps = allSiteLocalIpv4().map { it.second }.toSet()
            var ssid: String? = null
            var psk: String? = null
            var sec: String? = null
            var base: String? = null

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val credentials = runCatchingCancellable { awaitHotspot(app) }.getOrNull()
                if (generation != sendGeneration.get()) return@launch
                if (credentials != null) {
                    ssid = credentials.ssid
                    psk = credentials.psk
                    sec = credentials.sec
                    val hotspotIp = resolveHotspotIpv4(beforeIps)
                    if (generation != sendGeneration.get()) return@launch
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
                val lanIp = lanIpv4Excluding()
                if (lanIp != null) {
                    base = "http://$lanIp:$port"
                    registerService(app, port, meta)
                }
            }

            if (base == null) {
                val group = runCatchingCancellable { awaitWifiDirect(app) }.getOrNull()
                if (generation != sendGeneration.get()) return@launch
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
            val baseHost = base.substringAfter("://").substringBefore('/').substringBefore(':')
            val lanFallback = if (ssid != null) {
                lanIpv4Excluding(baseHost)
                    ?.let { "http://$it:$port/share/workspace.bin" }
                    ?.takeIf { it != binUrl }
            } else {
                null
            }
            val qr = ShareQr(
                url = binUrl,
                sha256 = pkg.sha256,
                workspaceId = pkg.id,
                title = pkg.title,
                versionLabel = pkg.versionLabel,
                ssid = ssid,
                psk = psk,
                sec = sec,
                lanUrl = lanFallback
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

    private suspend fun startServer(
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
        val running = started ?: error("could not bind a share port")
        server = running
        return runCatching { running.engine.resolvedConnectors().firstOrNull()?.port }.getOrNull()
            ?: DEFAULT_PORT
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

    /**
     * Joins the QR's hotspot (when it carries one), then pulls and verifies its bytes.
     *
     * Suspending on purpose: the caller's `LaunchedEffect` owns the attempt, so Retry or a
     * dismissed sheet cancels the join/download before the next attempt starts, and the
     * `finally` only releases the network this call bound.
     */
    suspend fun receiveFromQrSuspending(
        context: Context,
        qr: ShareQr
    ): WorkspaceSharePackager.Verdict = withContext(Dispatchers.IO) {
        val app = context.applicationContext
        appContext = app
        val generation = receiveGeneration.incrementAndGet()
        update { it.copy(status = "Connecting to ${qr.ssid ?: qr.url}…") }
        try {
            val joined = if (qr.ssid.isNullOrBlank()) {
                JoinOutcome.Connected
            } else {
                runCatchingCancellable { joinHotspot(app, qr.ssid, qr.psk.orEmpty(), qr.sec) }
                    .getOrElse { error ->
                        JoinOutcome.Failed(
                            "could not join the sender's hotspot (SSID: ${qr.ssid}): " +
                                (error.message ?: error::class.java.simpleName)
                        )
                    }
            }
            when (joined) {
                JoinOutcome.Connected -> fetchAndVerify(
                    context = app,
                    url = qr.url,
                    expectedSha = qr.sha256,
                    extraUrls = listOfNotNull(qr.lanUrl),
                    requireBoundNetwork = !qr.ssid.isNullOrBlank()
                )

                is JoinOutcome.Failed -> {
                    val lan = qr.lanUrl
                    if (lan == null) {
                        update { it.copy(status = joined.reason) }
                        WorkspaceSharePackager.Verdict.Bounced(
                            "Rejected: ${joined.reason}",
                            joined.code,
                            400
                        )
                    } else {
                        update { it.copy(status = "${joined.reason} — trying the shared Wi-Fi LAN…") }
                        fetchAndVerify(app, qr.url, qr.sha256, extraUrls = listOf(lan))
                    }
                }
            }
        } finally {
            if (generation == receiveGeneration.get()) releaseNetwork()
        }
    }

    private suspend fun fetchAndVerify(
        context: Context,
        url: String,
        expectedSha: String,
        extraUrls: List<String> = emptyList(),
        requireBoundNetwork: Boolean = false
    ): WorkspaceSharePackager.Verdict {
        val candidates = candidateUrls(url, extra = extraUrls)
        val download = downloadFromCandidates(candidates, requireBoundNetwork) { candidate ->
            val host = runCatching { URL(candidate).host }.getOrDefault(candidate)
            update {
                it.copy(
                    status = if (candidate == candidates.first()) {
                        "Downloading from $host…"
                    } else {
                        "Retrying via $host…"
                    }
                )
            }
        }
        val (targetUrl, bytes) = download.getOrElse { error ->
            return WorkspaceSharePackager.Verdict.Bounced(
                "Rejected: download failed (${error.message})",
                "DOWNLOAD_FAILED",
                400
            )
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

    /**
     * Every address worth trying, in order: the QR's own URL, the hotspot gateway the platform
     * reported, the gateway inferred from our own hotspot address, then any LAN fallback.
     *
     * A `WifiNetworkSpecifier` network has no default route, so a URL carrying a non-AP address
     * (a stale `wlan0` IP) fails with `ENETUNREACH`; the later candidates are the ones that work.
     */
    internal fun candidateUrls(
        url: String,
        gatewayIp: String? = hotspotGatewayIp,
        localIp: String? = hotspotLocalIp,
        extra: List<String> = emptyList()
    ): List<String> {
        val hosts = buildList {
            gatewayIp?.takeIf { it.isNotBlank() }?.let(::add)
            localIp?.let(::inferSubnetGateway)?.let(::add)
        }
        return (listOf(url) + hosts.mapNotNull { peerUrlWithHost(url, it) } + extra)
            .filter { it.startsWith("http") }
            .distinct()
    }

    internal suspend fun downloadFromCandidates(
        candidates: List<String>,
        requireBoundNetwork: Boolean = false,
        onAttempt: ((String) -> Unit)? = null
    ): Result<Pair<String, ByteArray>> {
        var last: Throwable? = null
        for (candidate in candidates) {
            onAttempt?.invoke(candidate)
            val attempt = download(candidate, requireBoundNetwork)
            attempt.getOrNull()?.let { return Result.success(candidate to it) }
            last = attempt.exceptionOrNull()
            if (requireBoundNetwork && boundNetwork == null) break
        }
        return Result.failure(last ?: IOException("no candidate address to download from"))
    }

    /**
     * `netd` installs the per-network routing rule a few hundred milliseconds after
     * `onLinkPropertiesChanged`, so the first connect can still answer `ENETUNREACH`.
     */
    private suspend fun download(rawUrl: String, requireBoundNetwork: Boolean): Result<ByteArray> {
        var last: Throwable? = null
        repeat(FETCH_ATTEMPTS) { attempt ->
            if (attempt > 0) delay(FETCH_RETRY_DELAY_MS)
            val result = runCatching { fetchBytes(rawUrl, requireBoundNetwork) }
            result.getOrNull()?.let { return Result.success(it) }
            val error = result.exceptionOrNull()
            last = error
            if (requireBoundNetwork && boundNetwork == null) {
                return Result.failure(
                    IOException("lost the sender's hotspot before the download completed")
                )
            }
            if (!isTransient(error)) return result
        }
        return Result.failure(last ?: IOException("download failed"))
    }

    private fun isTransient(error: Throwable?): Boolean {
        if (error == null) return false
        if (error is NoRouteToHostException || error is SocketException) return true
        val message = error.message ?: return false
        return listOf(
            "ENETUNREACH",
            "EHOSTUNREACH",
            "ECONNREFUSED",
            "ECONNRESET",
            "Network is unreachable",
            "No route to host",
            "Connection refused"
        ).any { message.contains(it, ignoreCase = true) }
    }

    /** `192.168.43.17` → `192.168.43.1`; the SoftAP is always the first host of its subnet. */
    internal fun inferSubnetGateway(address: String): String? {
        val parts = address.split('.')
        if (parts.size != 4) return null
        if (parts.any { it.toIntOrNull() == null }) return null
        return "${parts[0]}.${parts[1]}.${parts[2]}.1"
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
     *
     * With [requireBoundNetwork] a missing binding is an error, never a silent fall back to the
     * default (cellular) route — that is what produced `connect failed: ENETUNREACH` from `/::`.
     */
    private fun openLanSocket(url: URL, requireBoundNetwork: Boolean = false): Socket {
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
        val network = boundNetwork
        if (requireBoundNetwork && network == null) {
            throw IOException("lost the sender's hotspot before the download completed")
        }
        val factory = network?.socketFactory ?: SocketFactory.getDefault()
        return factory.createSocket().apply {
            soTimeout = 30_000
            connect(InetSocketAddress(address, port), SOCKET_CONNECT_TIMEOUT_MS)
        }
    }

    internal fun fetchBytes(rawUrl: String, requireBoundNetwork: Boolean = false): ByteArray {
        val url = URL(rawUrl)
        openLanSocket(url, requireBoundNetwork).use { socket ->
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
                            sec = when {
                                cfg.securityType == SoftApConfiguration.SECURITY_TYPE_OPEN -> "open"
                                cfg.securityType == SoftApConfiguration.SECURITY_TYPE_WPA3_OWE -> "open"
                                cfg.securityType == SoftApConfiguration.SECURITY_TYPE_WPA3_OWE_TRANSITION -> "open"
                                cfg.securityType == SoftApConfiguration.SECURITY_TYPE_WPA3_SAE -> "wpa3"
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
                        update { it.copy(status = hotspotFailure(reason)) }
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

    private fun hotspotFailure(reason: Int): String = when (reason) {
        WifiManager.LocalOnlyHotspotCallback.ERROR_NO_CHANNEL ->
            "Could not start hotspot (no Wi-Fi channel available)"
        WifiManager.LocalOnlyHotspotCallback.ERROR_INCOMPATIBLE_MODE ->
            "Turn off Mobile Hotspot / Tethering first so Peer Share can start"
        WifiManager.LocalOnlyHotspotCallback.ERROR_TETHERING_DISALLOWED ->
            "Hotspot is disallowed by device policy"
        else -> "Could not start hotspot (enable Wi-Fi & Location and try again)"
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
                val handler = Handler(Looper.getMainLooper())

                // createGroup()'s onSuccess fires before the group is queryable, so retry the
                // info requests instead of reading null once and giving up.
                fun resolveConnection(group: WifiP2pGroup?) {
                    manager.requestConnectionInfo(channel) { info ->
                        if (!cont.isActive) return@requestConnectionInfo
                        val ssid = group?.networkName?.trim()?.removeSurrounding("\"")
                        val psk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            group?.passphrase?.trim()?.removeSurrounding("\"")
                        } else {
                            null
                        }
                        val ownerIp = info?.groupOwnerAddress?.hostAddress
                        if (ssid.isNullOrBlank() || psk.isNullOrBlank() || ownerIp.isNullOrBlank()) {
                            cont.resume(null)
                        } else {
                            cont.resume(WifiDirectGroup(ssid = ssid, psk = psk, ownerIp = ownerIp))
                        }
                    }
                }

                fun requestGroup(attempt: Int) {
                    if (!cont.isActive) return
                    manager.requestGroupInfo(channel) { group ->
                        if (!cont.isActive) return@requestGroupInfo
                        if (group == null && attempt < 10) {
                            handler.postDelayed({ requestGroup(attempt + 1) }, 300)
                        } else {
                            resolveConnection(group)
                        }
                    }
                }

                manager.createGroup(channel, object : WifiP2pManager.ActionListener {
                    override fun onSuccess() = requestGroup(0)

                    override fun onFailure(reason: Int) {
                        if (cont.isActive) cont.resume(null)
                    }
                })
            }
        }

    private suspend fun joinHotspot(context: Context, ssid: String, psk: String, sec: String?): JoinOutcome {
        val security = sec?.lowercase() ?: if (psk.isBlank()) "open" else "wpa2"
        if (security != "open" && psk.isBlank()) {
            return JoinOutcome.Failed("the sender's hotspot ($ssid) needs a passphrase the QR did not carry")
        }
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            withTimeoutOrNull(CONNECT_TIMEOUT_MS) {
                requestWifiNetwork(context, ssid, psk, security)
            } ?: JoinOutcome.Failed("timed out waiting to connect to hotspot (SSID: $ssid)")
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
    ): JoinOutcome =
        suspendCancellableCoroutine { cont ->
            val manager = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE)
                as? ConnectivityManager
            if (manager == null) {
                if (cont.isActive) cont.resume(JoinOutcome.Failed("network manager is unavailable on this device"))
                return@suspendCancellableCoroutine
            }
            networkCallback?.let { runCatching { manager.unregisterNetworkCallback(it) } }
            networkCallback = null
            boundNetwork = null
            hotspotGatewayIp = null
            hotspotLocalIp = null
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
                    if (networkCallback !== this) return
                    manager.bindProcessToNetwork(network)
                    boundNetwork = network
                    update { it.copy(status = "Connected to $ssid — waiting for an address…") }
                }

                override fun onLinkPropertiesChanged(network: Network, linkProperties: LinkProperties) {
                    if (networkCallback !== this) return
                    if (boundNetwork == null) boundNetwork = network
                    if (boundNetwork != network) return
                    val ipv4 = linkProperties.linkAddresses
                        .firstOrNull { it.address is Inet4Address }
                        ?.address?.hostAddress ?: return
                    hotspotLocalIp = ipv4
                    resolveWifiGateway(context, linkProperties)?.let { hotspotGatewayIp = it }
                    update { it.copy(status = "Connected to $ssid — downloading…") }
                    if (cont.isActive) cont.resume(JoinOutcome.Connected)
                }

                override fun onUnavailable() {
                    if (networkCallback !== this) return
                    if (cont.isActive) {
                        cont.resume(
                            JoinOutcome.Failed(
                                "could not join the sender's hotspot (SSID: $ssid). Ensure both " +
                                    "phones have Wi-Fi & Location on and tap Connect on the system prompt."
                            )
                        )
                    }
                }

                override fun onLost(network: Network) {
                    if (networkCallback !== this) return
                    if (boundNetwork == network) {
                        manager.bindProcessToNetwork(null)
                        boundNetwork = null
                        hotspotGatewayIp = null
                    }
                }
            }
            networkCallback = callback
            cont.invokeOnCancellation { releaseNetwork(callback) }
            try {
                manager.requestNetwork(request, callback, CONNECT_TIMEOUT_MS.toInt())
            } catch (error: SecurityException) {
                releaseNetwork(callback)
                if (cont.isActive) {
                    cont.resume(
                        JoinOutcome.Failed(
                            "missing CHANGE_NETWORK_STATE or Wi-Fi permission: ${error.message}"
                        )
                    )
                }
            } catch (error: RuntimeException) {
                releaseNetwork(callback)
                if (cont.isActive) {
                    cont.resume(
                        JoinOutcome.Failed("could not request the hotspot network: ${error.message}")
                    )
                }
            }
        }

    /**
     * A `WifiNetworkSpecifier` network has no default route, so `isDefaultRoute` is never true
     * there; the DHCP server address, any gateway route, or the platform DHCP table names the
     * peer, and [inferSubnetGateway] covers the rest.
     */
    @Suppress("DEPRECATION")
    private fun resolveWifiGateway(context: Context, linkProperties: LinkProperties): String? {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            linkProperties.dhcpServerAddress?.hostAddress?.let { return it }
        }
        linkProperties.routes.firstNotNullOfOrNull { route ->
            val gateway = route.gateway
            if (gateway is Inet4Address && !gateway.isAnyLocalAddress) gateway.hostAddress else null
        }?.let { return it }
        return runCatching {
            val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            wifi?.dhcpInfo?.let { info -> intToIpv4(info.serverAddress) ?: intToIpv4(info.gateway) }
        }.getOrNull()?.takeIf { sameSubnet(it, hotspotLocalIp) }
    }

    private fun sameSubnet(left: String?, right: String?): Boolean {
        val a = left?.split('.') ?: return false
        val b = right?.split('.') ?: return false
        return a.size == 4 && b.size == 4 && a.take(3) == b.take(3)
    }

    private fun intToIpv4(value: Int): String? {
        if (value == 0) return null
        return "${value and 0xFF}.${(value shr 8) and 0xFF}.${(value shr 16) and 0xFF}.${(value shr 24) and 0xFF}"
    }

    /** API 21–28: bind the process so sockets never fall back to the cellular route. */
    @Suppress("DEPRECATION")
    private fun bindWifiNetworkLegacy(context: Context) {
        val manager = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE)
            as? ConnectivityManager ?: return
        val network = runCatching {
            manager.allNetworks.firstOrNull { candidate ->
                manager.getNetworkCapabilities(candidate)
                    ?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
            }
        }.getOrNull() ?: return
        boundNetwork = network
        runCatching { manager.bindProcessToNetwork(network) }
    }

    /**
     * API < 29 join. `SupplicantState.COMPLETED` only means the L2 association is up — the
     * DHCP lease arrives later, and connecting before it exists throws `ENETUNREACH`.
     */
    @Suppress("DEPRECATION")
    private suspend fun legacyWifiNetwork(context: Context, ssid: String, psk: String): JoinOutcome {
        val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            ?: return JoinOutcome.Failed("Wi-Fi is unavailable on this device")
        val open = psk.isBlank()
        val configuration = WifiConfiguration().apply {
            SSID = "\"$ssid\""
            if (!open) preSharedKey = "\"$psk\""
            allowedKeyManagement.set(
                if (open) WifiConfiguration.KeyMgmt.NONE else WifiConfiguration.KeyMgmt.WPA_PSK
            )
        }
        val netId = runCatching { wifi.addNetwork(configuration) }.getOrDefault(-1)
        if (netId == -1) {
            return JoinOutcome.Failed("could not register the sender's hotspot (SSID: $ssid)")
        }
        runCatching { wifi.disconnect() }
        val enabled = runCatching { wifi.enableNetwork(netId, true) }.getOrDefault(false)
        runCatching { wifi.reconnect() }
        if (!enabled) {
            return JoinOutcome.Failed("could not enable the sender's hotspot (SSID: $ssid)")
        }
        update { it.copy(status = "Connecting to $ssid…") }
        val deadline = System.currentTimeMillis() + CONNECT_TIMEOUT_MS
        while (System.currentTimeMillis() < deadline) {
            val info = runCatching { wifi.connectionInfo }.getOrNull()
            val dhcp = runCatching { wifi.dhcpInfo }.getOrNull()
            val current = info?.ssid?.trim()?.removeSurrounding("\"")
            if (current == ssid &&
                info?.supplicantState == SupplicantState.COMPLETED &&
                dhcp != null &&
                dhcp.ipAddress != 0
            ) {
                hotspotLocalIp = intToIpv4(dhcp.ipAddress)
                hotspotGatewayIp = intToIpv4(dhcp.serverAddress) ?: intToIpv4(dhcp.gateway)
                bindWifiNetworkLegacy(context)
                update { it.copy(status = "Connected to $ssid — downloading…") }
                return JoinOutcome.Connected
            }
            delay(250)
        }
        return JoinOutcome.Failed("timed out waiting to connect to hotspot (SSID: $ssid)")
    }

    // ---- teardown ---------------------------------------------------------------------

    /**
     * Stops this sender. The generation bump makes a still-running [startSend] bail at its next
     * checkpoint, and the server stop is serialised behind [startSend]'s own startup so a
     * teardown can never close the server a later start just opened.
     */
    fun stopSend(stopServer: Boolean = true) {
        sendGeneration.incrementAndGet()
        sendJob?.cancel()
        sendJob = null
        teardownSenderTransports()
        if (stopServer) {
            stopJob = scope.launch { serverMutex.withLock { stopServerLocked() } }
        }
        update {
            it.copy(
                mode = if (it.mode == Mode.DISCOVERING) Mode.DISCOVERING else Mode.IDLE,
                serverUrl = null,
                qrJson = null,
                ssid = null
            )
        }
    }

    /** Closes the hotspot, its NSD advertisement and any Wi-Fi Direct group. */
    private fun teardownSenderTransports() {
        runCatching { nsdManager?.let { manager -> registration?.let { manager.unregisterService(it) } } }
        registration = null
        runCatching { hotspot?.close() }
        hotspot = null
        runCatching { p2pManager?.removeGroup(p2pChannel, null) }
        p2pManager = null
        p2pChannel = null
    }

    /** Stops the Ktor server on an IO thread, serialised with [startSend]'s startup. */
    private suspend fun stopServerLocked() {
        val running = server
        server = null
        if (running != null) {
            withContext(Dispatchers.IO) { runCatching { running.stop(200, 800) } }
        }
    }

    /** Releases the receiver's bound Wi-Fi network without touching the sender's state. */
    fun stopReceive() {
        receiveGeneration.incrementAndGet()
        releaseNetwork()
    }

    fun stopDiscovery() {
        runCatching { nsdManager?.let { manager -> discovery?.let { manager.stopServiceDiscovery(it) } } }
        discovery = null
        update { it.copy(mode = if (it.mode == Mode.SENDING) Mode.SENDING else Mode.IDLE, senders = emptyList()) }
    }

    fun stop() {
        stopSend()
        stopReceive()
        stopDiscovery()
        update { State() }
    }

    /**
     * Only the callback that owns the binding may clear it: a late `onLost`/`finally` from an
     * abandoned attempt used to unbind the network a newer Retry had just joined.
     */
    private fun releaseNetwork(expected: ConnectivityManager.NetworkCallback? = null) {
        val active = networkCallback
        if (expected != null && active !== expected) return
        val manager = appContext?.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        if (active != null) {
            runCatching { manager?.unregisterNetworkCallback(active) }
            if (networkCallback === active) networkCallback = null
        }
        runCatching { manager?.bindProcessToNetwork(null) }
        boundNetwork = null
        hotspotGatewayIp = null
        hotspotLocalIp = null
    }

    // ---- helpers ----------------------------------------------------------------------

    /** A router-LAN address, i.e. every site-local IPv4 that is not the hotspot's own. */
    private fun lanIpv4Excluding(excluded: String? = null): String? =
        allSiteLocalIpv4().map { it.second }.firstOrNull { it != excluded }

    /**
     * Polls for the SoftAP address. A generic (non-AP) interface is only accepted after the
     * whole window expired: a `wlan0` that renews its router lease while the AP comes up is not
     * the peer, and a receiver bound to the hotspot cannot route to it.
     */
    private suspend fun resolveHotspotIpv4(before: Set<String>): String? {
        repeat(HOTSPOT_LOOKUP_ATTEMPTS) {
            selectHotspotIpv4(allSiteLocalIpv4(), before, allowGenericFallback = false)?.let { return it }
            delay(HOTSPOT_LOOKUP_DELAY_MS)
        }
        return selectHotspotIpv4(allSiteLocalIpv4(), before)
    }

    internal fun selectHotspotIpv4(
        candidates: List<Pair<String, String>>,
        before: Set<String>,
        allowGenericFallback: Boolean = true
    ): String? {
        val eligible = candidates.filterNot { IGNORED_IFACE.matches(it.first) }
        // 1. New IP on a dedicated AP/P2P interface (`ap*`, `swlan*`, `softap*`, `wlan[1-9]`, `p2p*`)
        eligible.firstOrNull { (name, ip) -> ip !in before && AP_IFACE.matches(name) }
            ?.let { return it.second }
        // 2. Existing AP interface `.1` gateway
        eligible.firstOrNull { (name, ip) -> AP_IFACE.matches(name) && ip.endsWith(".1") }
            ?.let { return it.second }
        // 3. Single-radio (non-DBS) devices reuse wlan0 as AP, usually with a new `.1` IP
        eligible.firstOrNull { (_, ip) -> ip !in before && ip.endsWith(".1") }
            ?.let { return it.second }
        if (!allowGenericFallback) return null
        // 4. Last-resort fallback only after polling window expires
        return eligible.firstOrNull { (_, ip) -> ip !in before }?.second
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

/** `runCatching` for suspend blocks: cancellation must propagate, not look like a failure. */
private inline fun <T> runCatchingCancellable(block: () -> T): Result<T> = try {
    Result.success(block())
} catch (error: CancellationException) {
    throw error
} catch (error: Throwable) {
    Result.failure(error)
}
