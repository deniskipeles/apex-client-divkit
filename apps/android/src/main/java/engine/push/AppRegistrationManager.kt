package engine.push

import android.content.Context
import android.os.Build
import com.example.BuildConfig
import com.example.enginehost.DeviceIdentity
import com.example.enginehost.WorkspacePermissionStore
import com.example.enginehost.WorkspaceProvisioner
import com.example.enginehost.WorkspaceToolPermissions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

/** One queued gateway alert, as `/device/sync-pending` returns it. */
data class PushAlert(
    val id: String,
    val workspaceKey: String,
    val event: String,
    val title: String,
    val body: String,
    val route: String? = null,
    val section: String? = null,
    val queuedAt: Long = 0L,
)

/** The HTTP surface registration needs; injectable so tests never touch the network. */
interface PushGatewayTransport {
    suspend fun postJson(path: String, body: JsonObject): JsonObject?
    suspend fun getJson(path: String): JsonObject?
}

class OkHttpPushGatewayTransport(
    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build(),
) : PushGatewayTransport {

    override suspend fun postJson(path: String, body: JsonObject): JsonObject? = withContext(Dispatchers.IO) {
        runCatching {
            val request = Request.Builder()
                .url(GatewayConfig.route(path))
                .post(body.toString().toRequestBody(JSON))
                .build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) return@use null
                Json.parseToJsonElement(response.body?.string().orEmpty()) as? JsonObject
            }
        }.getOrNull()
    }

    override suspend fun getJson(path: String): JsonObject? = withContext(Dispatchers.IO) {
        runCatching {
            val request = Request.Builder().url(GatewayConfig.route(path)).get().build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) return@use null
                Json.parseToJsonElement(response.body?.string().orEmpty()) as? JsonObject
            }
        }.getOrNull()
    }

    private companion object {
        val JSON = "application/json; charset=utf-8".toMediaType()
    }
}

/**
 * Registers this install with the push gateway and drains what it queued while we were away.
 *
 * The deployed gateway is keyed by `deviceId` + `origin`, so this app sends its `app_<32 hex>`
 * id as `deviceId` and the workspace's public `wskey_…` as `origin`. The gateway mints its own
 * `pk_live_…` client id per pair — that id, not the app's `workspace://…`, is what `/device/mute`
 * and `/dispatch` take, so it is cached per workspace key.
 *
 * Everything fails closed: without `APEX_APP_KEY` there is no `appId`, and no request is sent.
 */
class AppRegistrationManager(
    private val context: Context,
    private val transport: PushGatewayTransport = OkHttpPushGatewayTransport(),
    private val clock: () -> Long = System::currentTimeMillis,
    /** The install's `app_<32 hex>` id; injectable so the flow is testable without a build key. */
    private val appIdProvider: () -> String? = { DeviceIdentity.appId() },
) {

    private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val registerMutex = Mutex()
    private var lastRegisterAt = 0L

    val appId: String? get() = appIdProvider()

    fun cachedToken(): String = prefs.getString(KEY_TOKEN, "").orEmpty()

    /**
     * Asks Firebase for the install's token.
     *
     * A build with no `google-services.json` has no default `FirebaseApp`, so this returns null
     * instead of throwing — the gateway still registers the install, it just has no way to poke
     * it, and the drain runs on every resume instead. `Tasks.await` blocks, hence the IO thread.
     */
    suspend fun fetchToken(): String? = withContext(Dispatchers.IO) {
        if (com.google.firebase.FirebaseApp.getApps(context).isEmpty()) return@withContext null
        @Suppress("DEPRECATION") // the Task-based token read is what this Firebase version ships
        val tokenTask = com.google.firebase.messaging.FirebaseMessaging.getInstance().token
        runCatching { com.google.android.gms.tasks.Tasks.await(tokenTask) }.getOrNull()?.takeIf { it.isNotBlank() }?.also(::storeToken)
    }

    fun storeToken(token: String) {
        prefs.edit().putString(KEY_TOKEN, token).apply()
    }

    /** The gateway's `pk_live_…` id for [workspaceKey], or "" when it was never registered. */
    fun cachedClientId(workspaceKey: String): String =
        prefs.getString("$KEY_CLIENT$workspaceKey", "").orEmpty()

    fun lastRegistrationAt(): Long = prefs.getLong(KEY_REGISTERED_AT, 0L)

    /**
     * `POST /device/install`.
     *
     * [token] is omitted when blank: the gateway stores a unique `fcm_token`, and sending ""
     * makes two installs collide. [force] skips the debounce; the window exists because the
     * application, `onResume` and a network callback all ask at once.
     */
    suspend fun registerInstall(token: String? = null, force: Boolean = false): Boolean {
        val deviceId = appId ?: return false
        val effectiveToken = (token ?: cachedToken()).trim()
        return registerMutex.withLock {
            val now = clock()
            if (!force && now - lastRegisterAt < DEBOUNCE_MS) return@withLock false
            val body = buildJsonObject {
                put("deviceId", deviceId)
                put("deviceModel", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
                put("osVersion", "Android ${Build.VERSION.RELEASE} (SDK ${Build.VERSION.SDK_INT})")
                put("appVersion", BuildConfig.VERSION_NAME)
                put("platform", "android")
                if (effectiveToken.isNotEmpty()) put("fcmToken", effectiveToken)
            }
            val response = transport.postJson(GatewayConfig.INSTALL, body)
            if (response != null) {
                lastRegisterAt = now
                prefs.edit().putLong(KEY_REGISTERED_AT, now).apply()
            }
            response != null
        }
    }

    /** `POST /device/client-id` — mints and caches the gateway client id for a workspace key. */
    suspend fun registerWorkspace(workspaceKey: String): String? {
        val deviceId = appId ?: return null
        if (workspaceKey.isBlank()) return null
        cachedClientId(workspaceKey).takeIf { it.isNotEmpty() }?.let { return it }
        val body = buildJsonObject {
            put("deviceId", deviceId)
            put("origin", workspaceKey)
        }
        val clientId = transport.postJson(GatewayConfig.CLIENT_ID, body)
            ?.get("clientId")?.jsonPrimitive?.contentOrNull
            ?.takeIf { it.isNotBlank() }
            ?: return null
        prefs.edit().putString("$KEY_CLIENT$workspaceKey", clientId).apply()
        return clientId
    }

    /** `POST /device/mute` — mirrors the workspace's Background Alerts switch to the gateway. */
    suspend fun setWorkspaceMute(workspaceKey: String, muted: Boolean): Boolean {
        val clientId = registerWorkspace(workspaceKey) ?: return false
        val body = buildJsonObject {
            put("clientId", clientId)
            put("muted", muted)
        }
        return transport.postJson(GatewayConfig.MUTE, body) != null
    }

    /**
     * `GET /device/sync-pending` — drains the queue the gateway buffered while offline.
     *
     * The gateway deletes the queue on read, so a parse failure loses it. A response that is not
     * the expected shape is therefore treated as "nothing" rather than retried forever.
     */
    suspend fun drainPending(): List<PushAlert> {
        val deviceId = appId ?: return emptyList()
        val response = transport.getJson("${GatewayConfig.SYNC_PENDING}?deviceId=$deviceId") ?: return emptyList()
        val items = runCatching { response["notifications"]?.jsonArray }.getOrNull() ?: return emptyList()
        return items.mapNotNull { element ->
            val item = runCatching { element.jsonObject }.getOrNull() ?: return@mapNotNull null
            fun text(key: String) = item[key]?.jsonPrimitive?.contentOrNull.orEmpty()
            val notification = runCatching { item["notification"]?.jsonObject }.getOrNull()
            fun notice(key: String) = notification?.get(key)?.jsonPrimitive?.contentOrNull.orEmpty()
            PushAlert(
                id = text("id").ifBlank { "push_${text("queuedAt")}_${text("event")}" },
                workspaceKey = text("origin").ifBlank { text("workspaceKey") },
                event = text("event"),
                title = notice("title").ifBlank { text("event") },
                body = notice("body"),
                route = notice("route").ifBlank { null },
                section = notice("section").ifBlank { null },
                queuedAt = text("queuedAt").toLongOrNull() ?: 0L,
            )
        }
    }

    /** Registers every connected workspace and mirrors its mute state to the gateway. */
    suspend fun syncWorkspaces(disconnectedIds: Set<String>): Int {
        if (appId == null) return 0
        var synced = 0
        for (spec in WorkspaceProvisioner.defaultWorkspaces) {
            if (spec.tenantId in disconnectedIds) continue
            val key = spec.workspaceKey
            if (key.isBlank()) continue
            if (registerWorkspace(key) != null) {
                synced++
                setWorkspaceMute(key, muted = !backgroundAlertsEnabled(spec.tenantId))
            }
        }
        return synced
    }

    /** Reads the workspace's Background Alerts switch without a ViewModel. */
    private fun backgroundAlertsEnabled(tenantId: String): Boolean {
        val shipped = WorkspaceProvisioner.defaultWorkspaces
            .firstOrNull { it.tenantId == tenantId }?.defaultTools
            ?: WorkspaceToolPermissions()
        return WorkspacePermissionStore(context).load(tenantId, shipped).backgroundAlertsPush
    }

    /** The tenant id a `wskey_…` belongs to, or null when the workspace is not installed. */
    fun tenantForWorkspaceKey(workspaceKey: String): String? =
        WorkspaceProvisioner.defaultWorkspaces
            .firstOrNull { it.workspaceKey.isNotBlank() && it.workspaceKey == workspaceKey }
            ?.tenantId

    private companion object {
        const val PREFS_NAME = "apex_push_registration"
        const val KEY_TOKEN = "fcm_token"
        const val KEY_CLIENT = "gw_client:"
        const val KEY_REGISTERED_AT = "registered_at"
        const val DEBOUNCE_MS = 5_000L
    }
}
