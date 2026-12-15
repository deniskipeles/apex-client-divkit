package com.example

import android.content.Context
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import androidx.test.core.app.ApplicationProvider
import engine.db.ApexKitDatabaseEngine
import engine.db.WorkspaceDriverFactory
import engine.db.WorkspaceManager
import engine.db.currentAndroidContext
import engine.workspace.WorkspaceBackupManager
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.security.MessageDigest
import java.util.UUID
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class WorkspaceBackupTest {

    private lateinit var context: Context
    private lateinit var manager: WorkspaceManager

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        currentAndroidContext = { context }
        manager = WorkspaceManager(WorkspaceDriverFactory(context))
        runBlocking { manager.deleteWorkspace(WORKSPACE_ID) }
        File(context.cacheDir, "backup_test").deleteRecursively()
    }

    @After
    fun tearDown() {
        runBlocking { manager.deleteWorkspace(WORKSPACE_ID) }
        File(context.cacheDir, "backup_test").deleteRecursively()
    }

    @Test
    fun roundTripRestoresRecordsRelationsFilesAndPaths() = runBlocking {
        seedWorkspace()
        val archive = archive("roundtrip.apxbak")
        val info = WorkspaceBackupManager.export(
            context = context,
            manager = manager,
            workspaceId = WORKSPACE_ID,
            output = archive,
            passphrase = "correct horse battery staple"
        )
        assertTrue(info.encrypted)
        assertTrue(WorkspaceBackupManager.isEncrypted(archive.readBytes()))
        val inspected = WorkspaceBackupManager.inspect(
            context,
            archive,
            passphrase = "correct horse battery staple"
        )
        assertEquals(WORKSPACE_ID, inspected.workspaceId)
        assertTrue(inspected.encrypted)
        assertTrue(inspected.fileCount >= 2)

        manager.deleteWorkspace(WORKSPACE_ID)
        val result = WorkspaceBackupManager.restore(
            context = context,
            manager = manager,
            archive = archive,
            passphrase = "correct horse battery staple",
            overwrite = false
        )

        assertEquals(2L, result.recordCount)
        manager.useDatabase(WORKSPACE_ID) { db ->
            val engine = ApexKitDatabaseEngine(db.driver)
            assertEquals(2L, engine.countRecords("notes"))
            assertEquals(1L, db.driver.executeQuery(null, "SELECT COUNT(*) FROM _relations", 0).use {
                if (it.next().value) it.getLong(0) ?: 0L else 0L
            })
            val photo = db.driver.executeQuery(
                null,
                "SELECT json_extract(data, '$.photo_url') FROM records WHERE json_extract(data, '$.title') = 'alpha'",
                0
            ).use { if (it.next().value) it.getString(0) else null }
            assertTrue(photo.orEmpty().endsWith("/workspaces/$WORKSPACE_ID/media/photo.jpg"))
        }
        assertArrayEquals(
            byteArrayOf(1, 2, 3, 4),
            File(context.filesDir, "workspaces/$WORKSPACE_ID/media/photo.jpg").readBytes()
        )
    }

    @Test
    fun zipSlipEntryIsRejectedBeforeWritingOutsideStaging() {
        val archive = archive("slip.zip")
        ZipOutputStream(archive.outputStream()).use { out ->
            out.putNextEntry(ZipEntry("../../evil.txt"))
            out.write("owned".toByteArray())
            out.closeEntry()
        }
        val staging = File(context.cacheDir, "backup_test/slip-out")
        try {
            WorkspaceBackupManager.unpack(archive.inputStream(), staging)
            fail("unsafe zip entry must be rejected")
        } catch (failure: WorkspaceBackupManager.BackupException) {
            assertTrue(failure.message.orEmpty().contains("unsafe"))
        }
        assertFalse(File(context.cacheDir, "evil.txt").exists())
    }

    @Test
    fun managerRollbackRestoresFilesWhenTheNewDatabaseCannotOpen() = runBlocking {
        seedWorkspace()
        val badDb = File(context.cacheDir, "backup_test/bad.db")
        manager.vacuumInto(WORKSPACE_ID, badDb)
        val connection = BundledSQLiteDriver().open(badDb.absolutePath)
        try {
            connection.prepare("PRAGMA user_version = 99").use { while (it.step()) Unit }
        } finally {
            connection.close()
        }

        try {
            manager.replaceFromBackup(
                workspaceId = WORKSPACE_ID,
                database = badDb,
                sandbox = null,
                offlineCache = null,
                updateDir = null
            )
            fail("a newer database must fail to open")
        } catch (_: Throwable) {
            // Expected: the manager restores the rollback copy.
        }
        assertLiveDataIntact()
        assertTrue(File(context.filesDir, "workspaces/$WORKSPACE_ID/media/photo.jpg").isFile)
    }

    @Test
    fun unusableAppliedUpdateIsSkippedWithoutLosingData() = runBlocking {
        seedWorkspace()
        val updateDir = File(context.filesDir, "workspace_updates/$WORKSPACE_ID").apply { mkdirs() }
        File(updateDir, "workspace.bin").writeBytes(byteArrayOf(9, 9, 9))
        val archive = archive("with-update.zip")
        val info = WorkspaceBackupManager.export(
            context = context,
            manager = manager,
            workspaceId = WORKSPACE_ID,
            output = archive,
            plain = true
        )
        assertTrue(info.hasUpdate)

        manager.deleteWorkspace(WORKSPACE_ID)
        val result = WorkspaceBackupManager.restore(
            context = context,
            manager = manager,
            archive = archive,
            overwrite = false
        )
        assertFalse(result.updateInstalled)
        assertEquals(2L, result.recordCount)
        assertFalse(File(context.filesDir, "workspace_updates/$WORKSPACE_ID/workspace.bin").exists())
    }

    @Test
    fun wrongPassphraseFailsClosedAndLeavesLiveWorkspaceUntouched() = runBlocking {
        seedWorkspace()
        val archive = archive("encrypted-wrong-pass.apxbak")
        WorkspaceBackupManager.export(
            context = context,
            manager = manager,
            workspaceId = WORKSPACE_ID,
            output = archive,
            passphrase = "right passphrase"
        )

        try {
            WorkspaceBackupManager.restore(
                context = context,
                manager = manager,
                archive = archive,
                passphrase = "wrong passphrase",
                overwrite = true
            )
            fail("a wrong passphrase must not restore")
        } catch (failure: WorkspaceBackupManager.BackupException) {
            assertTrue(failure.message.orEmpty().contains("Wrong passphrase"))
        }
        assertLiveDataIntact()
    }

    @Test
    fun tamperedDatabaseIsRejectedAndLiveWorkspaceSurvives() = runBlocking {
        seedWorkspace()
        val archive = archive("plain.zip")
        WorkspaceBackupManager.export(
            context = context,
            manager = manager,
            workspaceId = WORKSPACE_ID,
            output = archive,
            plain = true
        )
        val tampered = archive("tampered.zip")
        repack(archive, tampered, updateHashes = false) { unpacked ->
            File(unpacked, "db/workspace.db").appendBytes(byteArrayOf(0))
        }

        try {
            WorkspaceBackupManager.restore(
                context = context,
                manager = manager,
                archive = tampered,
                overwrite = true
            )
            fail("checksum mismatch must be rejected")
        } catch (failure: WorkspaceBackupManager.BackupException) {
            assertTrue(failure.message.orEmpty().contains("Checksum mismatch"))
        }
        assertLiveDataIntact()
    }

    @Test
    fun newerSchemaIsRejectedAndLiveWorkspaceSurvives() = runBlocking {
        seedWorkspace()
        val archive = archive("plain-newer.zip")
        WorkspaceBackupManager.export(
            context = context,
            manager = manager,
            workspaceId = WORKSPACE_ID,
            output = archive,
            plain = true
        )
        val newer = archive("newer.zip")
        repack(archive, newer, updateHashes = true) { unpacked ->
            val db = File(unpacked, "db/workspace.db")
            val connection = BundledSQLiteDriver().open(db.absolutePath)
            try {
                connection.prepare("PRAGMA user_version = 99").use { while (it.step()) Unit }
            } finally {
                connection.close()
            }
        }

        try {
            WorkspaceBackupManager.restore(
                context = context,
                manager = manager,
                archive = newer,
                overwrite = true
            )
            fail("newer schema must be rejected")
        } catch (failure: WorkspaceBackupManager.BackupException) {
            assertTrue(failure.message.orEmpty().contains("newer version"))
        }
        assertLiveDataIntact()
    }

    @Test
    fun olderSchemaIsMigratedOnRestore() = runBlocking {
        seedWorkspace()
        val archive = archive("plain-older.zip")
        WorkspaceBackupManager.export(
            context = context,
            manager = manager,
            workspaceId = WORKSPACE_ID,
            output = archive,
            plain = true
        )
        val older = archive("older.zip")
        repack(archive, older, updateHashes = true) { unpacked ->
            val db = File(unpacked, "db/workspace.db")
            val connection = BundledSQLiteDriver().open(db.absolutePath)
            try {
                connection.prepare("PRAGMA user_version = 5").use { while (it.step()) Unit }
            } finally {
                connection.close()
            }
        }

        manager.deleteWorkspace(WORKSPACE_ID)
        WorkspaceBackupManager.restore(
            context = context,
            manager = manager,
            archive = older,
            overwrite = false
        )
        manager.useDatabase(WORKSPACE_ID) { db ->
            val version = db.driver.executeQuery(null, "PRAGMA user_version", 0).use {
                if (it.next().value) it.getLong(0) else 0L
            }
            assertEquals(6L, version)
            assertEquals(2L, ApexKitDatabaseEngine(db.driver).countRecords("notes"))
        }
    }

    @Test
    fun absoluteSandboxPathIsRewrittenToTheCurrentFilesDir() = runBlocking {
        seedWorkspace()
        val archive = archive("plain-prefix.zip")
        WorkspaceBackupManager.export(
            context = context,
            manager = manager,
            workspaceId = WORKSPACE_ID,
            output = archive,
            plain = true
        )
        val moved = archive("moved.zip")
        repack(archive, moved, updateHashes = false) { unpacked ->
            val manifest = File(unpacked, "backup.json")
            val parsed = Json.parseToJsonElement(manifest.readText()).jsonObject.toMutableMap()
            parsed["appFilesDirPrefix"] = JsonPrimitive("/data/user/10/com.example.old/files")
            manifest.writeText(JsonObject(parsed).toString())
        }

        manager.deleteWorkspace(WORKSPACE_ID)
        WorkspaceBackupManager.restore(
            context = context,
            manager = manager,
            archive = moved,
            overwrite = false
        )
        manager.useDatabase(WORKSPACE_ID) { db ->
            val photo = db.driver.executeQuery(
                null,
                "SELECT json_extract(data, '$.photo_url') FROM records WHERE json_extract(data, '$.title') = 'alpha'",
                0
            ).use { if (it.next().value) it.getString(0) else null }
            assertEquals(
                "file://${context.filesDir.absolutePath}/workspaces/$WORKSPACE_ID/media/photo.jpg",
                photo
            )
        }
    }

    private suspend fun seedWorkspace() {
        manager.useDatabase(WORKSPACE_ID) { db ->
            val engine = ApexKitDatabaseEngine(db.driver)
            engine.importTenantSchemaJson(
                """{"collections":[{"id":901,"name":"notes","schema":{"fields":{"title":{"type":"string","uid":"f_note_title"},"photo_url":{"type":"string","uid":"f_note_photo"}}}}]}"""
            )
            val alpha = engine.insertRecord(
                "notes",
                buildJsonObject {
                    put("title", "alpha")
                    put("photo_url", "file:///data/user/10/com.example.old/files/workspaces/$WORKSPACE_ID/media/photo.jpg")
                }
            )
            val beta = engine.insertRecord("notes", buildJsonObject { put("title", "beta") })
            db.driver.executeUpdate(
                null,
                "INSERT INTO _relations (origin_rec_id, target_rec_id, properties) VALUES (?, ?, ?)",
                3
            ) {
                bindString(0, alpha)
                bindString(1, beta)
                bindString(2, "{}")
            }
        }
        val media = File(context.filesDir, "workspaces/$WORKSPACE_ID/media").apply { mkdirs() }
        media.resolve("photo.jpg").writeBytes(byteArrayOf(1, 2, 3, 4))
    }

    private suspend fun assertLiveDataIntact() {
        manager.useDatabase(WORKSPACE_ID) { db ->
            assertEquals(2L, ApexKitDatabaseEngine(db.driver).countRecords("notes"))
        }
        assertArrayEquals(
            byteArrayOf(1, 2, 3, 4),
            File(context.filesDir, "workspaces/$WORKSPACE_ID/media/photo.jpg").readBytes()
        )
    }

    private fun archive(name: String): File =
        File(context.cacheDir, "backup_test/$name").apply { parentFile?.mkdirs() }

    private fun repack(
        source: File,
        destination: File,
        updateHashes: Boolean,
        mutate: (File) -> Unit
    ) {
        val root = File(context.cacheDir, "backup_test/repack-${UUID.randomUUID()}").apply { mkdirs() }
        try {
            WorkspaceBackupManager.unpack(source.inputStream(), root)
            mutate(root)
            if (updateHashes) {
                val manifestFile = File(root, "backup.json")
                val manifest = Json.parseToJsonElement(manifestFile.readText()).jsonObject.toMutableMap()
                val hashes = root.walkTopDown()
                    .filter { it.isFile && it.name != "backup.json" }
                    .associate { file ->
                        file.relativeTo(root).invariantSeparatorsPath to JsonPrimitive(sha256(file))
                    }
                manifest["sha256s"] = JsonObject(hashes)
                manifestFile.writeText(JsonObject(manifest).toString())
            }
            ZipOutputStream(destination.outputStream()).use { out ->
                root.walkTopDown()
                    .filter { it.isFile }
                    .sortedBy { it.path }
                    .forEach { file ->
                        out.putNextEntry(ZipEntry(file.relativeTo(root).invariantSeparatorsPath))
                        file.inputStream().use { it.copyTo(out) }
                        out.closeEntry()
                    }
            }
        } finally {
            root.deleteRecursively()
        }
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(8192)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                digest.update(buffer, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private companion object {
        const val WORKSPACE_ID = "backup_ws"
    }
}
