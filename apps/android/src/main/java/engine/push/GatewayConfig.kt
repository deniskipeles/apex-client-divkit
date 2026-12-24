package engine.push

import com.example.BuildConfig

/**
 * One place for every push-gateway address.
 *
 * The URLs used to be literals in `SduiEngineUiState` and in a diagnostics snippet, so the
 * gateway a build talked to could not be changed without editing three files. The base comes
 * from `-PpushGatewayUrl=` / `PUSH_GATEWAY_URL` (`BuildConfig.PUSH_GATEWAY_URL`).
 *
 * `x-device-id` is the header ApexKit's connection hooks read to mark an install online
 * (`watch-conn-open` → `markDeviceOnlineFromHeaders`), and it is the same value sent as
 * `deviceId` on the `/device/…` routes.
 */
object GatewayConfig {

    const val DEFAULT_BASE = "https://kipeles-apexkit.hf.space/tenant/apexapp-push"

    /** Header carrying the install's `app_<32 hex>` id on WS and SSE connections. */
    const val DEVICE_HEADER = "x-device-id"

    val baseUrl: String
        get() = BuildConfig.PUSH_GATEWAY_URL.trim().trimEnd('/').ifBlank { DEFAULT_BASE }

    /** ApexKit's realtime routes under the tenant's gateway script. */
    val wsUrl: String
        get() = baseUrl
            .replaceFirst("https://", "wss://")
            .replaceFirst("http://", "ws://") + "/api/v1/realtime/ws"

    val sseUrl: String get() = "$baseUrl/api/v1/realtime/sse"

    fun route(path: String): String = baseUrl + path

    const val INSTALL = "/device/install"
    const val CLIENT_ID = "/device/client-id"
    const val MUTE = "/device/mute"
    const val SYNC_PENDING = "/device/sync-pending"
}
