package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import engine.db.WorkspaceDriverFactory
import engine.db.WorkspaceManager
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

/**
 * Tenants journal in memory, so no `-wal`/`-shm` sidecar is written and nothing can grow
 * unnoticed on disk. `WorkspaceManager.reclaim` still clears a sidecar left by an older build
 * and vacuums the main file, which is what the Files tab's Reclaim action reports.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class WorkspaceReclaimTest {

    private val context: Context = ApplicationProvider.getApplicationContext()

    @Test
    fun `tenant journal is in memory and writes no sidecar`() = runBlocking {
        val driver = WorkspaceDriverFactory(context).create("mem_ws")
        driver.executeQuery(null, "PRAGMA journal_mode", 0).use { cursor ->
            assertTrue(cursor.next().value)
            assertEquals("memory", cursor.getString(0)?.lowercase())
        }
        driver.executeUpdate(null, "CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, v TEXT)", 0)
        repeat(50) { index ->
            driver.executeUpdate(null, "INSERT INTO t (v) VALUES (?)", 1) { bindString(0, "row$index") }
        }
        val path = context.getDatabasePath("workspace_mem_ws.db").absolutePath
        assertFalse("MEMORY journal must not write a -wal file", File("$path-wal").exists())
        assertFalse("MEMORY journal must not write a -shm file", File("$path-shm").exists())
        driver.close()
    }

    @Test
    fun `reclaim clears a legacy sidecar and keeps the rows readable`() = runBlocking {
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val driver = manager.getDriver("reclaim_ws")
        driver.executeUpdate(null, "CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY, v BLOB)", 0)
        repeat(400) { index ->
            driver.executeUpdate(null, "INSERT INTO t (v) VALUES (?)", 1) {
                bindBytes(0, ByteArray(1024) { index.toByte() })
            }
        }

        // A stale sidecar from an older WAL build must disappear on reclaim.
        val path = context.getDatabasePath("workspace_reclaim_ws.db").absolutePath
        val legacyWal = File("$path-wal")
        legacyWal.writeBytes(ByteArray(4096))
        assertTrue(legacyWal.exists())

        val freed = manager.reclaim("reclaim_ws")
        assertFalse("reclaim must delete the legacy -wal", legacyWal.exists())
        assertTrue("reclaim should report the bytes it removed", freed >= 4096L)

        var rows = 0L
        driver.executeQuery(null, "SELECT COUNT(*) FROM t", 0).use { cursor ->
            if (cursor.next().value) rows = cursor.getLong(0) ?: 0L
        }
        assertEquals(400L, rows)
    }
}
