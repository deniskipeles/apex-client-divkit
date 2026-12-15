package com.example

import engine.workspace.WorkspaceBundle
import engine.workspace.WorkspaceCard
import engine.workspace.WorkspaceSharePackager
import engine.workspace.WorkspaceUpdate
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Peer sharing is the one path where another device supplies the workspace bytes. Verification
 * must run before anything is written, so a pinned or expired bundle bounces without leaving a
 * partial install in `workspace_updates/`.
 */
class WorkspaceShareTest {

    private val key = engine.workspace.WorkspaceCipher.keyFrom(
        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    )
    private val otherKey = engine.workspace.WorkspaceCipher.keyFrom(
        "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"
    )

    private fun tempDir(): File = File.createTempFile("share", "test").let {
        it.delete()
        it.mkdirs()
        it
    }

    private fun bundle() = WorkspaceBundle(
        manifest = buildJsonObject {
            put("format", "apex.workspace/1")
            put("id", "acme_pos")
            put("title", "Acme POS")
            put("version", buildJsonObject {
                put("major", 1)
                put("minor", 0)
                put("patch", 0)
            })
        },
        hub = buildJsonObject { put("card", buildJsonObject { put("log_id", "acme_hub") }) },
        catalog = null,
        cards = listOf(WorkspaceCard("home", buildJsonObject { put("type", "container") })),
        collections = emptyList(),
        icons = emptyMap()
    )

    @Test
    fun unrestrictedPackageVerifiesAndInstalls() {
        val filesDir = tempDir()
        val pkg = WorkspaceSharePackager.exportBin(bundle(), key = key).getOrThrow()

        assertTrue(engine.workspace.WorkspaceCipher.isEncrypted(pkg.bytes))
        assertEquals(WorkspaceSharePackager.sha256(pkg.bytes), pkg.sha256)

        val verdict = WorkspaceSharePackager.verify(
            bytes = pkg.bytes,
            key = key,
            appId = "app_self",
            now = System.currentTimeMillis()
        )
        assertTrue("unrestricted bundle must be accepted: $verdict", verdict is WorkspaceSharePackager.Verdict.Accepted)
        val accepted = verdict as WorkspaceSharePackager.Verdict.Accepted
        val outcome = WorkspaceSharePackager.install(accepted, filesDir)
        assertTrue(outcome.ok)
        assertTrue(File(filesDir, "workspace_updates/acme_pos/workspace.bin").isFile)
        assertNotNull(WorkspaceUpdate.updatedBundle("acme_pos", filesDir, key))
    }

    @Test
    fun pinnedToAnotherDeviceBouncesWithoutInstalling() {
        val filesDir = tempDir()
        val pkg = WorkspaceSharePackager.exportBin(
            bundle(),
            restrictions = WorkspaceSharePackager.Restrictions(pinnedAppId = "app_other"),
            key = key
        ).getOrThrow()

        val verdict = WorkspaceSharePackager.verify(
            bytes = pkg.bytes,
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
        val issuedAt = System.currentTimeMillis() - 5L * 86_400_000L
        val pkg = WorkspaceSharePackager.exportBin(
            bundle(),
            restrictions = WorkspaceSharePackager.Restrictions(ttlDays = 1),
            key = key,
            now = issuedAt
        ).getOrThrow()

        val verdict = WorkspaceSharePackager.verify(
            bytes = pkg.bytes,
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
        val pkg = WorkspaceSharePackager.exportBin(bundle(), key = key).getOrThrow()

        val verdict = WorkspaceSharePackager.verify(
            bytes = pkg.bytes,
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
    fun workspaceCanOptOutOfPeerSharing() {
        val access = buildJsonObject { put("allowPeerShare", JsonPrimitive(false)) }
        val blocked = bundle().copy(manifest = JsonObject(bundle().manifest + ("access" to access)))

        val result = WorkspaceSharePackager.exportBin(blocked, key = key)
        assertTrue(result.isFailure)
        assertTrue(result.exceptionOrNull()!!.message!!.contains("does not permit peer sharing"))
    }

    @Test
    fun devEphemeralKeyTravelsWithThePackage() {
        val pkg = WorkspaceSharePackager.exportBin(
            bundle(),
            key = null,
            allowEphemeralKey = true
        ).getOrThrow()
        val transferKey = pkg.transferKeyHex
        assertNotNull("a dev handoff must carry its transfer key", transferKey)

        val verdict = WorkspaceSharePackager.verify(
            bytes = pkg.bytes,
            key = engine.workspace.WorkspaceCipher.keyFrom(transferKey!!),
            appId = "app_self",
            now = System.currentTimeMillis()
        )
        assertTrue(verdict is WorkspaceSharePackager.Verdict.Accepted)
    }

    @Test
    fun prodWithoutKeyRefusesToSeal() {
        val result = WorkspaceSharePackager.exportBin(
            bundle(),
            key = null,
            allowEphemeralKey = false
        )
        assertTrue(result.isFailure)
        assertTrue(result.exceptionOrNull()!!.message!!.contains("no workspace key"))
    }

    @Test
    fun restrictionsMergeIntoTheAccessBlock() {
        val sealed = WorkspaceSharePackager.applyRestrictions(
            bundle(),
            WorkspaceSharePackager.Restrictions(ttlHours = 12, pinnedAppId = "app_target"),
            now = 1_700_000_000_000L
        )
        val access = sealed.manifest["access"] as JsonObject
        assertEquals("12", access["ttlHours"]!!.toString())
        assertEquals("app_target", access["pinnedAppIds"]!!.toString().trim('[', ']', '"'))
        assertTrue(access["issuedAt"] != null)
        assertTrue(WorkspaceSharePackager.isRestricted(sealed))
    }
}
