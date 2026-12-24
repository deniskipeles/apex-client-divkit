package com.example

import com.example.enginehost.WorkspaceToolPermissions
import engine.push.PushAlert
import engine.push.RealtimeEngine
import io.ktor.http.ContentType
import io.ktor.server.application.install
import io.ktor.server.cio.CIO as ServerCIO
import io.ktor.server.engine.EmbeddedServer
import io.ktor.server.engine.embeddedServer
import io.ktor.server.response.respondText
import io.ktor.server.routing.get
import io.ktor.server.routing.routing
import io.ktor.server.websocket.WebSockets
import io.ktor.sse.ServerSentEvent
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The gateway stream is one SSE subscription per workspace channel. These pin the frame decoding
 * and the two switches that decide whether an event is allowed to become an alert, plus one real
 * loopback stream so a broken transport fails without a device.
 */
class RealtimeEngineTest {

    private var server: EmbeddedServer<*, *>? = null
    private var port = 0

    @After
    fun tearDown() {
        server?.stop(100, 200)
        server = null
    }

    private fun frame(data: String?, event: String? = null, id: String? = null) =
        ServerSentEvent(data = data, event = event, id = id)

    @Test
    fun aGatewayFrameBecomesAnAlertWithItsNotificationCopy() {
        val alert = RealtimeEngine.decode(
            channel = "wskey_one",
            event = frame(
                data = """{"clientId":"pk_live_abc","appId":"app_1","payload":{"orderId":"4091"},"notification":{"title":"Kitchen Alert","body":"Order #4091 is boxed","route":"/orders/4091"}}""",
                event = "ORDER_READY",
                id = "7",
            ),
        )

        assertEquals("wskey_one", alert?.workspaceKey)
        assertEquals("ORDER_READY", alert?.event)
        assertEquals("Kitchen Alert", alert?.title)
        assertEquals("Order #4091 is boxed", alert?.body)
        assertEquals("/orders/4091", alert?.route)
    }

    @Test
    fun aBarePayloadStillSurfacesTheEventName() {
        val alert = RealtimeEngine.decode(
            channel = "wskey_one",
            event = frame(data = """{"event":"STOCK_LOW","payload":{"sku":"COF-1"}}"""),
        )

        assertEquals("STOCK_LOW", alert?.event)
        assertEquals("STOCK_LOW", alert?.title)
        assertTrue("the payload is the only body available", alert?.body?.contains("COF-1") == true)
    }

    @Test
    fun anEmptyFrameIsNotAnAlert() {
        assertNull(RealtimeEngine.decode("wskey_one", frame(data = null)))
        assertNull(RealtimeEngine.decode("wskey_one", frame(data = "   ")))
        assertNull(RealtimeEngine.decode("wskey_one", frame(data = "not json")))
    }

    @Test
    fun aChannelNameIsEncodedRatherThanAssumedSafe() {
        assertEquals("wskey_a_b", RealtimeEngine.encode("wskey_a_b"))
        assertEquals("a%20b%26c", RealtimeEngine.encode("a b&c"))
    }

    @Test
    fun aWorkspaceWithoutTheRealtimeSwitchIsNeverSubscribed() {
        val engine = engineWith(alerts = true, realtime = false, received = mutableListOf())

        engine.sync(listOf("owner_pos" to "wskey_one"))

        assertEquals(emptySet<String>(), engine.activeChannels)
        engine.shutdown()
    }

    @Test
    fun aStreamedEventReachesTheInboxOnlyWithBackgroundAlertsOn() = runBlocking {
        startServer()
        val received = mutableListOf<PushAlert>()
        val engine = engineWith(alerts = true, realtime = true, received = received)

        engine.sync(listOf("owner_pos" to "wskey_one"))
        val arrived = withTimeoutOrNull(10_000) {
            while (received.isEmpty()) delay(50)
            received.first()
        }
        engine.shutdown()

        assertTrue("no event arrived from the loopback stream", arrived != null)
        assertEquals("ORDER_READY", received.first().event)
        assertEquals("Kitchen Alert", received.first().title)
    }

    @Test
    fun backgroundAlertsOffDropsTheEventEvenWhileSubscribed() = runBlocking {
        startServer()
        val received = mutableListOf<PushAlert>()
        val engine = engineWith(alerts = false, realtime = true, received = received)

        engine.sync(listOf("owner_pos" to "wskey_one"))
        delay(2_000)
        engine.shutdown()

        assertEquals(emptyList<PushAlert>(), received)
    }

    private fun engineWith(
        alerts: Boolean,
        realtime: Boolean,
        received: MutableList<PushAlert>,
    ): RealtimeEngine {
        val permissions = WorkspaceToolPermissions(
            backgroundAlertsPush = alerts,
            realtimeEngineWsSse = realtime,
        )
        return RealtimeEngine(
            appIdProvider = { "app_test" },
            permissions = { permissions },
            onAlert = { _, alert -> received += alert },
            endpoint = { "http://127.0.0.1:$port/sse" },
        )
    }

    private fun startServer() {
        server = embeddedServer(ServerCIO, port = 0) {
            install(WebSockets)
            routing {
                get("/sse") {
                    call.respondText(
                        "id: 7\nevent: ORDER_READY\ndata: {\"notification\":{\"title\":\"Kitchen Alert\",\"body\":\"Order #4091 is boxed\"}}\n\n",
                        ContentType.Text.EventStream,
                    )
                }
            }
        }.also { it.start(wait = false) }
        port = runBlocking { server!!.engine.resolvedConnectors().first().port }
    }
}
