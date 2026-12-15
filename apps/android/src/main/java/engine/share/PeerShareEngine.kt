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
import android.net.wifi.p2p.WifiP2pManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.example.enginehost.DeviceIdentity
import engine.workspace.WorkspaceAccessPolicy
import engine.workspace.WorkspaceCipher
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
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.suspendCancellableCoroutine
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

/** How the sender's bytes reach the receiver. */
enum class ShareTransport {
    /** Both handsets on the same Wi-Fi; discovery through NSD. */
    LAN,

    /** No shared network: the sender starts a LocalOnlyHotspot and the QR carries its credentials. */
    HOTSPOT,

    /** OEM-restricted hotspot fallback: a Wi-Fi Direct group owner serves the same endpoints. */
    WIFI_DIRECT
}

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
    val versionLabel: String,
    val ssid: String? = null,
    val psk: String? = null,
    /** Dev-to-dev only: the ephemeral transfer key, never present in a prod build. */
    val key: String? = null
) {
    fun encode(): String = buildJsonObject {
        put("proto", JsonPrimitive(PeerShareEngine.PROTO))
        put("url", JsonPrimitive(url))
        put("sha256", JsonPrimitive(sha256))
        put("workspaceId", JsonPrimitive(workspaceId))
        put("version", JsonPrimitive(versionLabel))
        ssid?.let { put("ssid", JsonPrimitive(it)) }
        psk?.let { put("psk", JsonPrimitive(it)) }
        key?.let { put("key", JsonPrimitive(it)) }
    }.toString()

    companion object {
        fun parse(text: String): ShareQr? = runCatching {
            val json = Json.parseToJsonElement(text).jsonObject
            val url = json.str("url")?.takeIf { it.startsWith("http") } ?: return null
            ShareQr(
                url = url,
                sha256 = json.str("sha256").orEmpty(),
                workspaceId = json.str("workspaceId").orEmpty(),
                versionLabel = json.str("version").orEmpty(),
                ssid = json.str("ssid")?.takeIf { it.isNotBlank() },
                psk = json.str("psk")?.takeIf { it.isNotBlank() },
                key = json.str("key")?.takeIf { it.isNotBlank() }
            )
        }.getOrNull()
    }
}

/**
 * The peer-to-peer transport plane: a Ktor CIO server on the sender, NSD for shared-LAN
 * discovery, a LocalOnlyHotspot (or Wi-Fi Direct group) for the offline path, and a bound
 * Wi-Fi network on the receiver.
 *
 * The engine owns no workspace semantics — it serves the sealed bytes [WorkspaceSharePackager]
 * produced and hands whatever arrives back to the same verifier, so a bounce never touches
 * `workspace_updates/`.
 */
object PeerShareEngine {

    const val PROTO = "apex-p2p/1"
    const val SERVICE_TYPE = "_apexws._tcp."
    const val DEFAULT_PORT = 8089
    private const val HOTSPOT_IP = "192.168.49.1"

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
        val transport: ShareTransport? = null,
        val ssid: String? = null
    )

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

    private val _state = MutableStateFlow(State())
    val stateFlow: StateFlow<State> = _state.asStateFlow()

    fun state(): State = _state.value

    private fun update(block: (State) -> State) {
        _state.value = block(_state.value)
    }

    // ---- send -------------------------------------------------------------------------

    /**
     * Seals nothing itself: [pkg] is already sealed by [WorkspaceSharePackager.exportBin].
     * Starts the HTTP endpoints, then advertises them over the chosen transport.
     */
    fun startSend(
        context: Context,
        pkg: WorkspaceSharePackager.Package,
        transport: ShareTransport = ShareTransport.LAN,
        onBounce: ((String) -> Unit)? = null
    ) {
        stopSend()
        val app = context.applicationContext
        appContext = app
        val meta = ShareMeta(
            proto = PROTO,
            workspaceId = pkg.bundle.id,
            title = pkg.bundle.title,
            versionLabel = pkg.bundle.versionLabel,
            sizeBytes = pkg.bytes.size.toLong(),
            sha256 = pkg.sha256,
            restricted = pkg.restricted
        )
        scope.launch {
            val port = runCatching { startServer(meta, pkg.bytes, onBounce) }.getOrElse { error ->
                update {
                    it.copy(
                        status = "Could not start the share server: " +
                            (error.message ?: error::class.java.simpleName)
                    )
                }
                return@launch
            }
            update { it.copy(status = "Sharing ${pkg.bundle.title}…") }
            val lanIp = localIpv4()
            var ssid: String? = null
            var psk: String? = null
            var base: String? = null

            when {
                transport == ShareTransport.HOTSPOT && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O -> {
                    val credentials = runCatching { awaitHotspot(app) }.getOrNull()
                    if (credentials != null) {
                        ssid = credentials.first
                        psk = credentials.second
                        base = "http://$HOTSPOT_IP:$port"
                        registerService(app, port, meta)
                    }
                }
                transport == ShareTransport.WIFI_DIRECT -> {
                    val owner = runCatching { awaitWifiDirect(app) }.getOrNull()
                    base = "http://${owner ?: HOTSPOT_IP}:$port"
                    registerService(app, port, meta)
                }
                else -> {
                    registerService(app, port, meta)
                    base = lanIp?.let { "http://$it:$port" }
                }
            }
            if (base == null) {
                base = lanIp?.let { "http://$it:$port" } ?: "http://$HOTSPOT_IP:$port"
            }
            val binUrl = "$base/share/workspace.bin"
            val qr = ShareQr(
                url = binUrl,
                sha256 = pkg.sha256,
                workspaceId = pkg.bundle.id,
                versionLabel = pkg.bundle.versionLabel,
                ssid = ssid,
                psk = psk,
                key = pkg.transferKeyHex
            )
            update {
                it.copy(
                    mode = Mode.SENDING,
                    serverUrl = base,
                    qrJson = qr.encode(),
                    transport = transport,
                    ssid = ssid,
                    status = when {
                        ssid != null -> "Hotspot $ssid is serving ${pkg.bundle.title}"
                        else -> "Serving ${pkg.bundle.title} at $binUrl"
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
            onDone(fetchAndVerify(context.applicationContext, sender.url, sender.sha256, null))
        }
    }

    /** Joins the QR's hotspot (when it carries one), then pulls and verifies its bytes. */
    fun receiveFromQr(context: Context, qr: ShareQr, onDone: (WorkspaceSharePackager.Verdict) -> Unit) {
        val app = context.applicationContext
        appContext = app
        scope.launch {
            update { it.copy(status = "Connecting to ${qr.ssid ?: qr.url}…") }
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
            onDone(fetchAndVerify(app, qr.url, qr.sha256, qr.key))
        }
    }

    private suspend fun fetchAndVerify(
        context: Context,
        url: String,
        expectedSha: String,
        keyHex: String?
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
        val key = keyHex?.takeIf { it.isNotBlank() }
            ?.let { runCatching { WorkspaceCipher.keyFrom(it) }.getOrNull() }
            ?: WorkspaceRepository.key()
        val verdict = WorkspaceSharePackager.verify(
            bytes = bytes,
            key = key,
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
    private fun notifyBounce(binUrl: String, reason: String) {
        scope.launch {
            val base = binUrl.substringBeforeLast('/')
            runCatching {
                val connection = (URL("$base/bounce").openConnection() as HttpURLConnection).apply {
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

    private fun fetchBytes(url: String): ByteArray {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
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
        suspendCancellableCoroutine { cont ->
            val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            if (wifi == null) {
                if (cont.isActive) cont.resume(null)
                return@suspendCancellableCoroutine
            }
            val callback = object : WifiManager.LocalOnlyHotspotCallback() {
                override fun onStarted(reservation: WifiManager.LocalOnlyHotspotReservation) {
                    hotspot = reservation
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
                    if (cont.isActive) cont.resume(ssid to psk)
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

    private suspend fun awaitWifiDirect(context: Context): String? =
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
                        val owner = info?.groupOwnerAddress?.hostAddress
                        if (cont.isActive) cont.resume(owner)
                    }
                }

                override fun onFailure(reason: Int) {
                    if (cont.isActive) cont.resume(null)
                }
            })
        }

    private suspend fun joinHotspot(context: Context, ssid: String, psk: String): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            requestWifiNetwork(context, ssid, psk)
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
            val requested = runCatching {
                manager.requestNetwork(request, callback)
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

    fun stopSend() {
        // Ktor's stop waits out a grace period; never do that on the thread closing a sheet.
        val running = server
        server = null
        if (running != null) scope.launch { runCatching { running.stop(200, 800) } }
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
                transport = null,
                ssid = null
            )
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

    private fun localIpv4(): String? = runCatching {
        NetworkInterface.getNetworkInterfaces()
            .toList()
            .asSequence()
            .filter { it.isUp && !it.isLoopback }
            .flatMap { it.inetAddresses.toList().asSequence() }
            .filterIsInstance<Inet4Address>()
            .firstOrNull { it.isSiteLocalAddress && !it.isLoopbackAddress }
            ?.hostAddress
    }.getOrNull()
}

private fun JsonObject.str(key: String): String? =
    (this[key] as? JsonPrimitive)?.contentOrNull
