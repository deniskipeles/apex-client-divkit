package com.example

import android.content.Context
import com.sun.net.httpserver.HttpServer
import androidx.test.core.app.ApplicationProvider
import engine.workspace.WorkspaceBundle
import engine.workspace.WorkspaceBundleCodec
import engine.workspace.WorkspaceCard
import engine.workspace.WorkspaceCipher
import engine.workspace.WorkspaceRepository
import engine.workspace.WorkspaceSharePackager
import engine.workspace.WorkspaceUpdate
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.net.InetSocketAddress
import java.time.Instant

/**
 * Peer sharing is the one path where another device supplies the workspace bytes. The sender
 * must pass the existing signed `.bin` through untouched, and verification must run before
 * anything is written so a pinned or expired bundle bounces without a partial install.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class WorkspaceShareTest {

    private val key = WorkspaceCipher.keyFrom(
        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    )
    private val otherKey = WorkspaceCipher.keyFrom(
        "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"
    )

    private val context: Context get() = ApplicationProvider.getApplicationContext()

    private fun tempDir(): File = File.createTempFile("share", "test").let {
        it.delete()
        it.mkdirs()
        it
    }

    private fun bundle(access: JsonObject? = null, id: String = "acme_pos") = WorkspaceBundle(
        manifest = buildJsonObject {
            put("format", "apex.workspace/1")
            put("id", id)
            put("title", "Acme POS")
            put("version", buildJsonObject {
                put("major", 1)
                put("minor", 0)
                put("patch", 0)
            })
            access?.let { put("access", it) }
        },
        hub = buildJsonObject { put("card", buildJsonObject { put("log_id", "acme_hub") }) },
        catalog = null,
        cards = listOf(WorkspaceCard("home", buildJsonObject { put("type", "container") })),
        collections = emptyList(),
        icons = emptyMap()
    )

    private fun sealedBytes(bundle: WorkspaceBundle, sealKey: ByteArray = key): ByteArray =
        WorkspaceCipher.encrypt(
            WorkspaceBundleCodec.encode(bundle).toByteArray(Charsets.UTF_8),
            sealKey
        )

    private fun writeUpdate(filesDir: File, bytes: ByteArray, id: String = "acme_pos") {
        val dir = File(WorkspaceUpdate.directory(filesDir), id)
        dir.mkdirs()
        File(dir, "workspace.bin").writeBytes(bytes)
    }

    private fun withServer(path: String, body: ByteArray, block: (String) -> Unit) {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext(path) { exchange ->
            exchange.sendResponseHeaders(200, body.size.toLong())
            exchange.responseBody.use { it.write(body) }
        }
        server.start()
        try {
            block("http://127.0.0.1:${server.address.port}")
        } finally {
            server.stop(0)
        }
    }

    @Test
    fun rawSignedBinPassesThroughAndInstallsUnchanged() {
        val filesDir = tempDir()
        val bytes = sealedBytes(bundle())
        writeUpdate(filesDir, bytes)

        val pkg = WorkspaceSharePackager.loadShareableBin("acme_pos", context, filesDir, key)
            .getOrThrow()

        assertEquals("acme_pos", pkg.id)
        assertEquals("Acme POS", pkg.title)
        assertEquals(WorkspaceSharePackager.sha256(bytes), pkg.sha256)
        assertArrayEquals("the sender must not re-encrypt the gateway bytes", bytes, pkg.bytes)

        val verdict = WorkspaceSharePackager.verify(
            bytes = pkg.bytes,
            key = key,
            appId = "app_self",
            now = System.currentTimeMillis()
        )
        assertTrue("unrestricted bundle must be accepted: $verdict", verdict is WorkspaceSharePackager.Verdict.Accepted)
        val outcome = WorkspaceSharePackager.install(
            verdict as WorkspaceSharePackager.Verdict.Accepted,
            filesDir
        )
        assertTrue(outcome.ok)
        assertArrayEquals(
            bytes,
            File(filesDir, "workspace_updates/acme_pos/workspace.bin").readBytes()
        )
        assertNotNull(WorkspaceUpdate.updatedBundle("acme_pos", filesDir, key))
    }

    @Test
    fun plaintextOnlyWorkspaceIsRefused() {
        val filesDir = tempDir()

        val result = WorkspaceSharePackager.loadShareableBin("plain_only_ws", context, filesDir, key)

        assertTrue(result.isFailure)
        assertTrue(result.exceptionOrNull()!!.message!!.contains("No signed workspace.bin"))
    }

    @Test
    fun workspaceCanOptOutOfPeerSharing() {
        val access = buildJsonObject { put("allowPeerShare", JsonPrimitive(false)) }
        val filesDir = tempDir()
        writeUpdate(filesDir, sealedBytes(bundle(access)))

        val result = WorkspaceSharePackager.loadShareableBin("acme_pos", context, filesDir, key)

        assertTrue(result.isFailure)
        assertTrue(result.exceptionOrNull()!!.message!!.contains("does not permit peer sharing"))
    }

    @Test
    fun pinnedToAnotherDeviceBouncesWithoutInstalling() {
        val filesDir = tempDir()
        val access = buildJsonObject {
            put("pinnedAppIds", kotlinx.serialization.json.buildJsonArray {
                add(JsonPrimitive("app_other"))
            })
        }
        val bytes = sealedBytes(bundle(access))

        val verdict = WorkspaceSharePackager.verify(
            bytes = bytes,
            key = key,
            appId = "app_self",
            now = System.currentTimeMillis()
        )
        assertTrue(verdict is WorkspaceSharePackager.Verdict.Bounced)
        val bounced = verdict as WorkspaceSharePackager.Verdict.Bounced
        assertEquals("WRONG_DEVICE", bounced.code)
        assertTrue(bounced.reason.contains("pinned"))
        assertTrue(bounced.reason.contains("app_self"))
        assertEquals(403, bounced.httpStatus)

        assertFalse(File(filesDir, "workspace_updates/acme_pos").exists())
        assertTrue(WorkspaceUpdate.updatedBundle("acme_pos", filesDir, key) == null)
    }

    @Test
    fun expiredPackageBouncesWithoutInstalling() {
        val filesDir = tempDir()
        val access = buildJsonObject {
            put("issuedAt", Instant.ofEpochMilli(System.currentTimeMillis() - 5L * 86_400_000L).toString())
            put("ttlDays", 1)
        }
        val bytes = sealedBytes(bundle(access))

        val verdict = WorkspaceSharePackager.verify(
            bytes = bytes,
            key = key,
            appId = "app_self",
            now = System.currentTimeMillis()
        )
        assertTrue(verdict is WorkspaceSharePackager.Verdict.Bounced)
        val bounced = verdict as WorkspaceSharePackager.Verdict.Bounced
        assertEquals("EXPIRED", bounced.code)
        assertEquals(410, bounced.httpStatus)
        assertFalse(File(filesDir, "workspace_updates/acme_pos").exists())
    }

    @Test
    fun wrongWorkspaceKeyBounces() {
        val bytes = sealedBytes(bundle())

        val verdict = WorkspaceSharePackager.verify(
            bytes = bytes,
            key = otherKey,
            appId = "app_self",
            now = System.currentTimeMillis()
        )
        assertTrue(verdict is WorkspaceSharePackager.Verdict.Bounced)
        assertEquals(
            "WRONG_KEY",
            (verdict as WorkspaceSharePackager.Verdict.Bounced).code
        )
    }

    @Test
    fun installedIdsFindsEncryptedAndPlaintextUpdates() {
        val filesDir = tempDir()
        val root = WorkspaceUpdate.directory(filesDir)
        File(root, "z_bin").apply { mkdirs() }.let { File(it, "workspace.bin").writeBytes(byteArrayOf(1)) }
        File(root, "a_json").apply { mkdirs() }.let { File(it, "workspace.json").writeText("{}") }
        File(root, "empty").mkdirs()
        File(root, "not_a_dir").writeText("ignore me")

        assertEquals(listOf("a_json", "z_bin"), WorkspaceUpdate.installedIds(filesDir))
        assertTrue(WorkspaceUpdate.installedIds(null).isEmpty())
    }

    @Test
    fun loadAllDiscoversAnUpdateNotListedInTheBundledIndex() {
        val filesDir = tempDir()
        val custom = bundle(id = "shared_only")
        val stored = WorkspaceUpdate.store(
            filesDir = filesDir,
            id = "shared_only",
            raw = WorkspaceBundleCodec.encode(custom).toByteArray(Charsets.UTF_8),
            encrypted = false,
            fetched = custom,
            sourceUrl = "test"
        )
        assertTrue(stored.ok)

        val report = WorkspaceRepository.loadAll(filesDir = filesDir)

        assertTrue(report.bundles.any { it.id == "shared_only" })
    }


    @Test
    fun gatewayUpdateRejectsExpiredLicenceBeforeStore() {
        val filesDir = tempDir()
        val access = buildJsonObject {
            put("issuedAt", Instant.ofEpochMilli(System.currentTimeMillis() - 5L * 86_400_000L).toString())
            put("ttlDays", 1)
        }
        val expired = bundle(access)
        withServer(
            "/acme-pos/workspace.bin",
            WorkspaceBundleCodec.encode(expired).toByteArray(Charsets.UTF_8)
        ) { base ->
            val outcome = WorkspaceUpdate.apply(
                bundle = expired,
                filesDir = filesDir,
                baseUrlOverride = base,
                appId = "app_self",
                now = System.currentTimeMillis(),
                watermark = 0L
            )
            assertFalse(outcome.ok)
            assertTrue(outcome.message.contains("expired"))
            assertFalse(File(filesDir, "workspace_updates/acme_pos").exists())
        }
    }

    @Test
    fun gatewayUpdateStoresGrantedLicence() {
        val filesDir = tempDir()
        val current = bundle()
        withServer(
            "/acme-pos/workspace.bin",
            WorkspaceBundleCodec.encode(current).toByteArray(Charsets.UTF_8)
        ) { base ->
            val outcome = WorkspaceUpdate.apply(
                bundle = current,
                filesDir = filesDir,
                baseUrlOverride = base,
                appId = "app_self"
            )
            assertTrue(outcome.ok)
            assertNotNull(WorkspaceUpdate.updatedBundle("acme_pos", filesDir, key = null))
        }
    }

}
