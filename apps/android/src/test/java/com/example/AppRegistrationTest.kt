package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import engine.push.AppRegistrationManager
import engine.push.GatewayConfig
import engine.push.PushAlert
import engine.push.PushGatewayTransport
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The gateway is keyed by `deviceId` + `origin`, mints its own `pk_live_…` client id, and
 * deletes the queue on read. These pin the wire shapes and the fail-closed rule, without a
 * network: the transport is a fake that records what would have been sent.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class AppRegistrationTest {

    private val context: Context = ApplicationProvider.getApplicationContext()
    private val appId = "app_9f8e7d6c5b4a3210fedcba9876543210"

    private class RecordingTransport(
        private val responses: MutableMap<String, JsonObject> = mutableMapOf(),
    ) : PushGatewayTransport {
        val posts = mutableListOf<Pair<String, JsonObject>>()
        val gets = mutableListOf<String>()

        fun respond(path: String, body: JsonObject) {
            responses[path] = body
        }

        override suspend fun postJson(path: String, body: JsonObject): JsonObject? {
            posts += path to body
            return responses[path] ?: buildJsonObject { put("success", true) }
        }

        override suspend fun getJson(path: String): JsonObject? {
            gets += path
            return responses[path.substringBefore('?')]
        }
    }

    private fun manager(
        transport: PushGatewayTransport,
        id: String? = appId,
        clock: () -> Long = { 1_000_000L },
    ) = AppRegistrationManager(
        context = context,
        transport = transport,
        clock = clock,
        appIdProvider = { id },
    )

    @Test
    fun installOmitsABlankTokenSoTwoInstallsCannotCollide() = runBlocking {
        val transport = RecordingTransport()

        manager(transport).registerInstall()

        val (path, body) = transport.posts.single()
        assertEquals(GatewayConfig.INSTALL, path)
        assertEquals(appId, body["deviceId"]?.jsonPrimitive?.content)
        assertEquals("android", body["platform"]?.jsonPrimitive?.content)
        assertNull("a blank fcmToken must not be sent", body["fcmToken"])
    }

    @Test
    fun installSendsTheTokenWhenThereIsOne() = runBlocking {
        val transport = RecordingTransport()

        manager(transport).registerInstall(token = "tok_123")

        assertEquals("tok_123", transport.posts.single().second["fcmToken"]?.jsonPrimitive?.content)
    }

    @Test
    fun theGatewayClientIdIsCachedPerWorkspaceKey() = runBlocking {
        val transport = RecordingTransport().apply {
            respond(GatewayConfig.CLIENT_ID, buildJsonObject { put("clientId", "pk_live_abc") })
        }
        val manager = manager(transport)

        assertEquals("pk_live_abc", manager.registerWorkspace("wskey_one"))
        assertEquals("pk_live_abc", manager.registerWorkspace("wskey_one"))
        assertEquals("only one /device/client-id call", 1, transport.posts.size)
        assertEquals("wskey_one", transport.posts.single().second["origin"]?.jsonPrimitive?.content)
    }

    @Test
    fun mutingUsesTheGatewayClientIdNotTheWorkspaceId() = runBlocking {
        val transport = RecordingTransport().apply {
            respond(GatewayConfig.CLIENT_ID, buildJsonObject { put("clientId", "pk_live_abc") })
        }
        val manager = manager(transport)

        assertTrue(manager.setWorkspaceMute("wskey_one", muted = true))

        val mute = transport.posts.last()
        assertEquals(GatewayConfig.MUTE, mute.first)
        assertEquals("pk_live_abc", mute.second["clientId"]?.jsonPrimitive?.content)
        assertTrue(mute.second["muted"]?.jsonPrimitive?.content?.toBoolean() == true)
    }

    @Test
    fun drainParsesTheQueuedAlerts() = runBlocking {
        val transport = RecordingTransport().apply {
            respond(
                GatewayConfig.SYNC_PENDING,
                buildJsonObject {
                    put("success", true)
                    put("count", 1)
                    put(
                        "notifications",
                        kotlinx.serialization.json.buildJsonArray {
                            add(buildJsonObject {
                                put("id", "notif_1")
                                put("origin", "wskey_one")
                                put("event", "ORDER_READY")
                                put("queuedAt", 1792052316142L)
                                put("notification", buildJsonObject {
                                    put("title", "Kitchen Alert")
                                    put("body", "Order #4091 is boxed")
                                    put("route", "/orders/4091")
                                })
                            })
                        },
                    )
                },
            )
        }

        val alerts: List<PushAlert> = manager(transport).drainPending()

        assertEquals(1, alerts.size)
        assertEquals("notif_1", alerts.single().id)
        assertEquals("wskey_one", alerts.single().workspaceKey)
        assertEquals("Kitchen Alert", alerts.single().title)
        assertEquals("/orders/4091", alerts.single().route)
        assertTrue(transport.gets.single().contains("deviceId=$appId"))
    }

    @Test
    fun aMalformedQueueIsTreatedAsEmptyRatherThanRetried() = runBlocking {
        val transport = RecordingTransport().apply {
            respond(GatewayConfig.SYNC_PENDING, buildJsonObject { put("notifications", "nope") })
        }

        assertEquals(emptyList<PushAlert>(), manager(transport).drainPending())
    }

    @Test
    fun withoutAnAppKeyNothingLeavesTheDevice() = runBlocking {
        val transport = RecordingTransport()
        val manager = manager(transport, id = null)

        assertFalse(manager.registerInstall())
        assertNull(manager.registerWorkspace("wskey_one"))
        assertFalse(manager.setWorkspaceMute("wskey_one", muted = true))
        assertEquals(emptyList<PushAlert>(), manager.drainPending())
        assertEquals(emptyList<Pair<String, JsonObject>>(), transport.posts)
        assertEquals(emptyList<String>(), transport.gets)
    }

    @Test
    fun theDebounceCollapsesConcurrentRegistrations() = runBlocking {
        val transport = RecordingTransport()
        val manager = manager(transport)

        assertTrue(manager.registerInstall())
        assertFalse("the second call inside the window must be a no-op", manager.registerInstall())
        assertEquals(1, transport.posts.size)

        // A forced call bypasses the window (a token refresh is real news).
        assertTrue(manager.registerInstall(token = "tok_2", force = true))
        assertEquals(2, transport.posts.size)
    }

    @Test
    fun everyWorkspaceKeyMapsBackToItsTenant() {
        val manager = manager(RecordingTransport())
        val spec = com.example.enginehost.WorkspaceProvisioner.defaultWorkspaces
            .firstOrNull { it.workspaceKey.isNotBlank() }
            ?: return // no app key in this build: nothing to map, and nothing to assert

        assertEquals(spec.tenantId, manager.tenantForWorkspaceKey(spec.workspaceKey))
        assertNull(manager.tenantForWorkspaceKey("wskey_unknown"))
    }
}
