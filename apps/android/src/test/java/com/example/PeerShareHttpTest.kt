package com.example

import engine.share.PeerShareEngine
import engine.share.ShareQr
import io.ktor.http.ContentType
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
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import kotlin.concurrent.thread

class PeerShareHttpTest {

    private var server: EmbeddedServer<*, *>? = null
    private var port = 0

    @After
    fun tearDown() {
        server?.stop(100, 200)
        server = null
    }

    private fun startServer() {
        server = embeddedServer(ServerCIO, port = 0) {
            routing {
                get("/file") {
                    call.respondBytes(
                        "content-length body".toByteArray(),
                        ContentType.Application.OctetStream
                    )
                }
                get("/share/workspace.bin") {
                    call.respondBytes(
                        "content-length body".toByteArray(),
                        ContentType.Application.OctetStream
                    )
                }
                post("/share/bounce") {
                    received = call.receiveText()
                    call.respondText("ok")
                }
            }
        }.also { it.start(wait = false) }
        port = runBlocking { server!!.engine.resolvedConnectors().first().port }
    }

    @Test
    fun fetchBytesReadsAContentLengthResponseOverARawSocket() = runBlocking {
        startServer()
        assertArrayEquals(
            "content-length body".toByteArray(),
            PeerShareEngine.fetchBytes("http://127.0.0.1:$port/file")
        )
    }

    @Test
    fun fetchBytesReadsAChunkedResponseOverARawSocket() = runBlocking {
        val payload = "chunked body".toByteArray()
        ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { socket ->
            val worker = thread {
                socket.accept().use { client ->
                    val reader = BufferedReader(InputStreamReader(client.getInputStream()))
                    while (!reader.readLine().isNullOrEmpty()) Unit
                    val out = client.getOutputStream()
                    out.write(
                        ("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n" +
                            "4\r\nchun\r\n8\r\nked body\r\n0\r\n\r\n").toByteArray()
                    )
                    out.flush()
                }
            }
            assertArrayEquals(
                payload,
                PeerShareEngine.fetchBytes("http://127.0.0.1:${socket.localPort}/file")
            )
            worker.join(5_000)
        }
    }

    @Test
    fun notifyBouncePostsTheReasonOverARawSocket() = runBlocking {
        startServer()
        PeerShareEngine.notifyBounce(
            "http://127.0.0.1:$port/share/workspace.bin",
            "pinned to another device"
        )
        assertEquals("pinned to another device", received)
    }

    @Test
    fun shareQrRoundTripsTheSecurityType() {
        val qr = ShareQr(
            url = "http://192.168.49.1:8089/share/workspace.bin",
            sha256 = "abc",
            workspaceId = "chama_ledger",
            ssid = "AndroidShare_7004",
            psk = "secret",
            sec = "wpa3"
        )
        val parsed = ShareQr.parse(qr.encode())!!
        assertEquals("wpa3", parsed.sec)
        assertEquals("AndroidShare_7004", parsed.ssid)
        assertEquals("secret", parsed.psk)

        val legacy = ShareQr.parse(
            """{"proto":"${PeerShareEngine.PROTO}","url":"http://192.168.49.1:8089/share/workspace.bin","sha256":"abc","workspaceId":"x"}"""
        )!!
        assertNull(legacy.sec)
        assertNull(legacy.lanUrl)
    }

    @Test
    fun shareQrCarriesTheOptionalLanFallback() {
        val qr = ShareQr(
            url = "http://192.168.49.1:8089/share/workspace.bin",
            sha256 = "abc",
            workspaceId = "chama_ledger",
            ssid = "AndroidShare_7004",
            psk = "secret",
            sec = "wpa2",
            lanUrl = "http://192.168.121.248:8089/share/workspace.bin"
        )
        val parsed = ShareQr.parse(qr.encode())!!
        assertEquals("http://192.168.121.248:8089/share/workspace.bin", parsed.lanUrl)
    }

    @Test
    fun hotspotSelectionIgnoresAnExistingCellularAddress() {
        assertNull(
            PeerShareEngine.selectHotspotIpv4(
                listOf("wlan0" to "192.168.121.248"),
                setOf("192.168.121.248")
            )
        )
    }

    @Test
    fun hotspotSelectionIgnoresANewNonApAddressUntilPollingEnds() {
        val candidates = listOf("wlan0" to "192.168.121.248", "rmnet_data0" to "10.20.30.40")
        assertNull(
            PeerShareEngine.selectHotspotIpv4(candidates, emptySet(), allowGenericFallback = false)
        )
        assertEquals(
            "192.168.121.248",
            PeerShareEngine.selectHotspotIpv4(candidates, emptySet(), allowGenericFallback = true)
        )
    }

    @Test
    fun hotspotSelectionAcceptsASingleRadioApThatReusesWlan0() {
        assertEquals(
            "192.168.43.1",
            PeerShareEngine.selectHotspotIpv4(
                listOf("wlan0" to "192.168.43.1"),
                setOf("192.168.121.248"),
                allowGenericFallback = false
            )
        )
    }

    @Test
    fun hotspotSelectionPrefersANewApInterface() {
        assertEquals(
            "192.168.49.1",
            PeerShareEngine.selectHotspotIpv4(
                listOf(
                    "rmnet_data0" to "10.20.30.40",
                    "wlan0" to "192.168.121.248",
                    "ap0" to "192.168.49.1"
                ),
                setOf("192.168.121.248")
            )
        )
    }

    @Test
    fun hotspotSelectionUsesAnExistingApGateway() {
        assertEquals(
            "192.168.49.1",
            PeerShareEngine.selectHotspotIpv4(
                listOf("ap0" to "192.168.49.1", "wlan0" to "192.168.121.248"),
                setOf("192.168.49.1", "192.168.121.248")
            )
        )
    }

    @Test
    fun peerUrlRewriteKeepsThePortAndPath() {
        assertEquals(
            "http://192.168.49.1:8089/share/workspace.bin",
            PeerShareEngine.peerUrlWithHost(
                "http://192.168.121.248:8089/share/workspace.bin",
                "192.168.49.1"
            )
        )
    }

    @Test
    fun inferredGatewayIsTheFirstHostOfTheSubnet() {
        assertEquals("192.168.121.1", PeerShareEngine.inferSubnetGateway("192.168.121.45"))
        assertEquals("192.168.43.1", PeerShareEngine.inferSubnetGateway("192.168.43.17"))
        assertNull(PeerShareEngine.inferSubnetGateway("192.168.43"))
        assertNull(PeerShareEngine.inferSubnetGateway("not-an-address"))
    }

    @Test
    fun candidateUrlsTryTheAdvertisedAddressThenTheHotspotGateways() {
        assertEquals(
            listOf(
                "http://192.168.121.248:8089/share/workspace.bin",
                "http://192.168.43.1:8089/share/workspace.bin",
                "http://192.168.1.5:8089/share/workspace.bin"
            ),
            PeerShareEngine.candidateUrls(
                url = "http://192.168.121.248:8089/share/workspace.bin",
                gatewayIp = "192.168.43.1",
                localIp = "192.168.43.17",
                extra = listOf("http://192.168.1.5:8089/share/workspace.bin")
            )
        )
    }

    @Test
    fun candidateUrlsInferTheGatewayWhenThePlatformReportsNone() {
        assertEquals(
            listOf(
                "http://192.168.43.7:8089/share/workspace.bin",
                "http://192.168.43.1:8089/share/workspace.bin"
            ),
            PeerShareEngine.candidateUrls(
                url = "http://192.168.43.7:8089/share/workspace.bin",
                gatewayIp = null,
                localIp = "192.168.43.17"
            )
        )
    }

    @Test
    fun downloadFromCandidatesFallsBackPastAnUnreachableAddress() = runBlocking {
        startServer()
        val deadPort = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { it.localPort }
        val attempted = mutableListOf<String>()
        val result = PeerShareEngine.downloadFromCandidates(
            candidates = listOf(
                "http://127.0.0.1:$deadPort/share/workspace.bin",
                "http://127.0.0.1:$port/share/workspace.bin"
            ),
            onAttempt = { attempted += it }
        )
        val (url, bytes) = result.getOrThrow()
        assertEquals("http://127.0.0.1:$port/share/workspace.bin", url)
        assertArrayEquals("content-length body".toByteArray(), bytes)
        assertEquals(
            listOf(
                "http://127.0.0.1:$deadPort/share/workspace.bin",
                "http://127.0.0.1:$port/share/workspace.bin"
            ),
            attempted
        )
    }

    @Test
    fun downloadFromCandidatesReportsTheLastFailure() = runBlocking {
        val deadPort = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { it.localPort }
        val result = PeerShareEngine.downloadFromCandidates(
            listOf("http://127.0.0.1:$deadPort/share/workspace.bin")
        )
        assertTrue(result.isFailure)
        assertNotNull(result.exceptionOrNull())
    }

    private var received: String = ""
}
