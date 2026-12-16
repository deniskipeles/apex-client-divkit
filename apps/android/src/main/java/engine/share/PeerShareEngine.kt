package engine.share

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiConfiguration
import android.net.wifi.WifiManager
import android.net.wifi.WifiNetworkSpecifier
import android.net.wifi.p2p.WifiP2pGroup
import android.net.wifi.p2p.WifiP2pManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.example.enginehost.DeviceIdentity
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
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.NetworkInterface
import java.net.URL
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
    val psk: String? = null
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
                psk = json.str("psk")?.takeIf { it.isNotBlank() }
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
    private const val HOTSPOT_LOOKUP_ATTEMPTS = 15
    private const val HOTSPOT_LOOKUP_DELAY_MS = 100L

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
    private data class WifiDirectGroup(val ssid: String?, val psk: String?, val ownerIp: String?)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var appContext: Context? = null
    private var server: EmbeddedServer<*, *>? = null
    private var nsdManager: NsdManager? = null
    private var registration: NsdManager.RegistrationListener? = null
    private var discovery: NsdManager.DiscoveryListener? = null
    /** `WifiManager.LocalOnlyHotspotReservation` (API 26) held as [AutoCloseable]. */
    private var hotspot: AutoCloseable? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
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

            val beforeIps = ipv4Addresses().map { it.address }.toSet()
            var ssid: String? = null
            var psk: String? = null
            var base: String? = null

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val credentials = runCatching { awaitHotspot(app) }.getOrNull()
                if (credentials != null) {
                    ssid = credentials.first?.trim('"')
                    psk = credentials.second?.trim('"')
                    val hotspotIp = resolveHotspotIpv4(beforeIps)
                    if (hotspotIp != null) {
                        base = "http://$hotspotIp:$port"
                    } else {
                        update { it.copy(status = "Hotspot started, but its IPv4 address was not found") }
                    }
                }
            }

            if (base == null) {
                val lanIp = localIpv4()
                if (lanIp != null) {
                    base = "http://$lanIp:$port"
                    registerService(app, port, meta)
                }
            }

            if (base == null) {
                runCatching { hotspot?.close() }
                hotspot = null
                val group = runCatching { awaitWifiDirect(app) }.getOrNull()
                if (group?.ownerIp != null) {
                    ssid = group.ssid?.trim('"')
                    psk = group.psk?.trim('"')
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
                psk = psk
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
                if (!qr.ssid.isNullOrBlank() && !qr.psk.isNullOrBlank()) {
                    val joined = runCatching { joinHotspot(app, qr.ssid, qr.psk) }.getOrDefault(false)
                    if (!joined) {
                        onDone(
                            WorkspaceSharePackager.Verdict.Bounced(
                                "Rejected: could not join the sender's hotspot",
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
        update { it.copy(status = "Downloading $url…") }
        val bytes = runCatching { fetchBytes(url) }.getOrElse {
            return WorkspaceSharePackager.Verdict.Bounced(
                "Rejected: download failed (${it.message})",
                "DOWNLOAD_FAILED",
                400
            )
        }
        if (expectedSha.isNotBlank() && !WorkspaceSharePackager.sha256(bytes).equals(expectedSha, true)) {
            notifyBounce(url, "checksum mismatch")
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
            sourceUrl = url
        )
        if (verdict is WorkspaceSharePackager.Verdict.Bounced) {
            notifyBounce(url, verdict.reason)
            update { it.copy(lastBounce = verdict.reason) }
        }
        return verdict
    }

    /** Best-effort report back to the sender's sheet, so its UI says why it bounced. */
    private suspend fun notifyBounce(binUrl: String, reason: String) {
        val base = binUrl.substringBeforeLast('/')
        withTimeoutOrNull(1_500) {
            runCatching {
                val connection = openConnection("$base/bounce").apply {
                    connectTimeout = 3000
                    readTimeout = 3000
                    requestMethod = "POST"
                    doOutput = true
                    setRequestProperty("Content-Type", "text/plain; charset=utf-8")
                }
                try {
                    connection.outputStream.use { it.write(reason.toByteArray(Charsets.UTF_8)) }
                    connection.responseCode
                } finally {
                    connection.disconnect()
                }
            }
        }
    }

    private fun openConnection(url: String): HttpURLConnection {
        val parsed = URL(url)
        val connection = boundNetwork?.openConnection(parsed) ?: parsed.openConnection()
        return connection as HttpURLConnection
    }

    private fun fetchBytes(url: String): ByteArray {
        val connection = openConnection(url).apply {
            connectTimeout = 8000
            readTimeout = 30000
            requestMethod = "GET"
        }
        try {
            val code = connection.responseCode
            if (code !in 200..299) throw java.io.IOException("HTTP $code")
            return connection.inputStream.use { it.readBytes() }
        } finally {
            connection.disconnect()
        }
    }

    // ---- transports -------------------------------------------------------------------

    @Suppress("DEPRECATION")
    @androidx.annotation.RequiresApi(Build.VERSION_CODES.O)
    private suspend fun awaitHotspot(context: Context): Pair<String?, String?>? =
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
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                            ssid = reservation.softApConfiguration.ssid
                            psk = reservation.softApConfiguration.passphrase
                        } else {
                            @Suppress("DEPRECATION")
                            ssid = reservation.wifiConfiguration?.SSID
                            @Suppress("DEPRECATION")
                            psk = reservation.wifiConfiguration?.preSharedKey
                        }
                        if (cont.isActive) {
                            cont.resume(ssid to psk)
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
                                        group?.passphrase
                                    } else {
                                        null
                                    }
                                    cont.resume(
                                        WifiDirectGroup(
                                            ssid = group?.networkName,
                                            psk = psk,
                                            ownerIp = info?.groupOwnerAddress?.hostAddress
                                        )
                                    )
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

    private suspend fun joinHotspot(context: Context, ssid: String, psk: String): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            withTimeoutOrNull(CONNECT_TIMEOUT_MS) { requestWifiNetwork(context, ssid, psk) } ?: false
        } else {
            legacyWifiNetwork(context, ssid, psk)
        }

    @androidx.annotation.RequiresApi(Build.VERSION_CODES.Q)
    private suspend fun requestWifiNetwork(context: Context, ssid: String, psk: String): Boolean =
        suspendCancellableCoroutine { cont ->
            val manager = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE)
                as? ConnectivityManager
            if (manager == null) {
                if (cont.isActive) cont.resume(false)
                return@suspendCancellableCoroutine
            }
            val specifier = WifiNetworkSpecifier.Builder()
                .setSsid(ssid)
                .apply { if (psk.isNotBlank()) setWpa2Passphrase(psk) }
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
                    if (cont.isActive) cont.resume(true)
                }

                override fun onUnavailable() {
                    if (cont.isActive) cont.resume(false)
                }

                override fun onLost(network: Network) {
                    if (boundNetwork == network) {
                        manager.bindProcessToNetwork(null)
                        boundNetwork = null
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
    private fun legacyWifiNetwork(context: Context, ssid: String, psk: String): Boolean {
        val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            ?: return false
        val configuration = WifiConfiguration().apply {
            SSID = "\"$ssid\""
            if (psk.isNotBlank()) preSharedKey = "\"$psk\""
            allowedKeyManagement.set(WifiConfiguration.KeyMgmt.WPA_PSK)
        }
        val netId = wifi.addNetwork(configuration)
        if (netId == -1) return false
        wifi.disconnect()
        val enabled = wifi.enableNetwork(netId, true)
        wifi.reconnect()
        return enabled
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
    }

    // ---- helpers ----------------------------------------------------------------------

    private fun localIpv4(): String? = ipv4Addresses().firstOrNull()?.address

    private suspend fun resolveHotspotIpv4(before: Set<String>): String? {
        repeat(HOTSPOT_LOOKUP_ATTEMPTS) {
            val fresh = ipv4Addresses().filter { it.address !in before }
            val preferred = fresh.firstOrNull { isApInterface(it.interfaceName) }
                ?: fresh.firstOrNull()
            if (preferred != null) return preferred.address
            delay(HOTSPOT_LOOKUP_DELAY_MS)
        }
        return null
    }

    private fun isApInterface(name: String): Boolean {
        val lower = name.lowercase()
        return lower.startsWith("ap") ||
            lower.startsWith("swlan") ||
            lower.startsWith("wlan1") ||
            lower.startsWith("wlan2")
    }

    private fun ipv4Addresses(): List<Ipv4Address> = runCatching {
        NetworkInterface.getNetworkInterfaces()
            .toList()
            .filter { it.isUp && !it.isLoopback }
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
