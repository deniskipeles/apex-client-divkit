package com.example

import androidx.test.core.app.ApplicationProvider
import engine.db.WorkspaceDatabase
import engine.sqlite.DirectSqliteDriver
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * ApexQuery v2 emits `json_extract` in every projection and filter, and JSON1 is a compile flag
 * of the platform's SQLite that Android below API 31 usually omits. The workspace driver runs on
 * the library the APK ships, so the engine never depends on the OS image for it.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class BundledSqliteTest {

    private fun driver(name: String) = DirectSqliteDriver(
        schema = WorkspaceDatabase.Schema,
        context = ApplicationProvider.getApplicationContext(),
        name = name,
    )

    private fun count(driver: DirectSqliteDriver, table: String): Long =
        driver.executeQuery(null, "SELECT COUNT(*) FROM $table", 0).use { cursor ->
            assertTrue(cursor.next().value)
            cursor.getLong(0) ?: 0L
        }

    @Test
    fun theBundledLibraryProvidesJson1() {
        val driver = driver("bundled_json1.db")
        try {
            assertTrue("the shipped SQLite must include JSON1", driver.supportsJson1)
            driver.executeQuery(null, "SELECT json_extract('{\"a\":42}', '$.a')", 0).use { cursor ->
                assertTrue(cursor.next().value)
                assertEquals(42L, cursor.getLong(0))
            }
        } finally {
            driver.close()
        }
    }

    @Test
    fun theSchemaIsCreatedAndVersionedOnFirstOpen() {
        val driver = driver("bundled_schema.db")
        try {
            driver.executeQuery(null, "PRAGMA user_version", 0).use { cursor ->
                assertTrue(cursor.next().value)
                assertEquals(WorkspaceDatabase.Schema.version, cursor.getLong(0))
            }
            assertEquals(0L, count(driver, "collections"))
        } finally {
            driver.close()
        }
    }

    @Test
    fun aTransactionRollsBackUnlessItIsMarkedSuccessful() {
        val driver = driver("bundled_tx.db")
        try {
            driver.executeUpdate(null, "CREATE TABLE t (v TEXT)", 0)

            driver.beginTransaction()
            driver.executeUpdate(null, "INSERT INTO t (v) VALUES ('a')", 0)
            driver.endTransaction()
            assertEquals("an unmarked transaction rolls back", 0L, count(driver, "t"))

            driver.beginTransaction()
            driver.executeUpdate(null, "INSERT INTO t (v) VALUES ('b')", 0)
            driver.setTransactionSuccessful()
            driver.endTransaction()
            assertEquals(1L, count(driver, "t"))
        } finally {
            driver.close()
        }
    }

    @Test
    fun aNestedTransactionRollsBackOnlyItsOwnStatements() {
        val driver = driver("bundled_nested_tx.db")
        try {
            driver.executeUpdate(null, "CREATE TABLE t (v TEXT)", 0)

            driver.beginTransaction()
            driver.executeUpdate(null, "INSERT INTO t (v) VALUES ('outer')", 0)

            driver.beginTransaction()
            driver.executeUpdate(null, "INSERT INTO t (v) VALUES ('inner')", 0)
            driver.endTransaction() // inner is not marked: savepoint rollback

            driver.setTransactionSuccessful()
            driver.endTransaction()

            driver.executeQuery(null, "SELECT v FROM t", 0).use { cursor ->
                assertTrue(cursor.next().value)
                assertEquals("outer", cursor.getString(0))
                assertFalse("the inner level rolled back on its own", cursor.next().value)
            }
        } finally {
            driver.close()
        }
    }
}
