package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import engine.db.EngineRegistry
import engine.db.OpResult
import engine.db.WorkspaceDriverFactory
import engine.db.WorkspaceManager
import com.example.enginehost.WorkspaceProvisioner
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The owner POS cards look products up by barcode/SKU; that query must reach the seeded rows. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class OwnerPosQueryTest {

    private fun ownerSpec() =
        WorkspaceProvisioner.defaultWorkspaces.first { it.tenantId == "owner_pos" }

    private fun query(registry: EngineRegistry, db: engine.db.WorkspaceDatabase, json: String): OpResult =
        registry.execute("db.query", db, "owner_pos", Json.parseToJsonElement(json).jsonObject)

    @Test
    fun `filtered inventory query matches a scanned barcode`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val spec = ownerSpec()

        manager.useDatabase(spec.tenantId) { db ->
            WorkspaceProvisioner.ensureTenantSchemaAndSeed(db, spec, registry)

            val scanned = query(
                registry, db,
                """{"table":"inventory","filter":{"${'$'}or":[{"barcode":"0123456789012"},{"sku":"0123456789012"}]},"limit":5}"""
            )
            assertTrue("expected rows, got $scanned", scanned is OpResult.Rows)
            assertEquals(1, (scanned as OpResult.Rows).rows.size)

            val bySku = query(
                registry, db,
                """{"table":"inventory","filter":{"${'$'}or":[{"barcode":"LAT-01"},{"sku":"LAT-01"}]},"limit":5}"""
            )
            assertEquals(1, (bySku as OpResult.Rows).rows.size)

            val unfiltered = query(registry, db, """{"table":"inventory","order_by":"name","limit":20}""")
            assertEquals(5, (unfiltered as OpResult.Rows).rows.size)
        }
    }

    @Test
    fun `inventory search payload filters by the typed query`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val spec = ownerSpec()

        fun payload(q: String) =
            """{"table":"inventory","filter":{"${'$'}or":[{"name":{"${'$'}contains":"$q"}},{"sku":{"${'$'}contains":"$q"}},{"barcode":{"${'$'}contains":"$q"}},{"code":{"${'$'}contains":"$q"}}]},"order_by":"name","limit":100}"""

        manager.useDatabase(spec.tenantId) { db ->
            WorkspaceProvisioner.ensureTenantSchemaAndSeed(db, spec, registry)
            val all = query(registry, db, payload("")) as OpResult.Rows
            assertEquals(5, all.rows.size)
            val lat = query(registry, db, payload("lat")) as OpResult.Rows
            assertEquals(1, lat.rows.size)
        }
    }
}
