package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.example.enginehost.WorkspaceProvisioner
import engine.db.EngineRegistry
import engine.db.OpResult
import engine.db.WorkspaceDriverFactory
import engine.db.WorkspaceManager
import engine.db.query.V2Query
import engine.workspace.WorkspaceBundle
import engine.workspace.WorkspaceRepository
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The owner POS cards read through ApexQuery v2. Every `local-db://op/db.query` action the
 * packaged workspace ships is dispatched through `EngineRegistry`, so a document the v2 compiler
 * cannot compile (an unknown field, a `window` without a group, a `select` shape it rejects)
 * fails here instead of rendering an empty list on a handset.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class OwnerPosV2QueryTest {

    private fun ownerSpec() =
        WorkspaceProvisioner.defaultWorkspaces.first { it.tenantId == "owner_pos" }

    private fun bundle(): WorkspaceBundle =
        WorkspaceRepository.loadAll(filesDir = null).bundles.first { it.id == "owner_pos" }

    private fun collect(element: JsonElement, out: MutableList<JsonObject>) {
        when (element) {
            is JsonObject -> {
                if (element["url"]?.jsonPrimitive?.contentOrNull == "local-db://op/db.query") {
                    (element["payload"] as? JsonObject)?.let { out.add(it) }
                }
                element.values.forEach { collect(it, out) }
            }
            is JsonArray -> element.forEach { collect(it, out) }
            else -> Unit
        }
    }

    /** Every distinct read payload the workspace ships: hub seed ops plus card actions. */
    private fun queryPayloads(): List<JsonObject> {
        val bundle = bundle()
        val out = mutableListOf<JsonObject>()
        collect(bundle.hub, out)
        bundle.cards.forEach { collect(it.body, out) }
        return out.distinctBy { it.toString() }
    }

    private fun run(
        registry: EngineRegistry,
        db: engine.db.WorkspaceDatabase,
        payload: JsonObject,
    ): OpResult = registry.execute("db.query", db, "owner_pos", payload)

    @Test
    fun `every read query compiles and runs`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val spec = ownerSpec()
        val payloads = queryPayloads()

        assertTrue("owner_pos ships no db.query actions: $payloads", payloads.size >= 6)

        manager.useDatabase(spec.tenantId) { db ->
            WorkspaceProvisioner.ensureTenantSchemaAndSeed(db, spec, registry)

            val legacy = mutableListOf<String>()
            for (payload in payloads) {
                val result = run(registry, db, payload)
                assertTrue(
                    "read query returned ${result::class.simpleName}: $payload",
                    result is OpResult.Rows || result is OpResult.Row,
                )
                if (!V2Query.isV2(payload)) legacy += payload.toString()
            }
            // The grand-total roll-up is the one read v2 cannot express: `aggregate` needs a
            // `groupBy`, and there is no column to group a sum over every row by.
            assertEquals("unexpected v1 reads: $legacy", 1, legacy.size)
            assertTrue("the v1 read is not the stock-value sum: $legacy", legacy.single().contains("\"sum\""))
        }
    }

    @Test
    fun `catalog and inventory pages project the row fields the cards render`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val spec = ownerSpec()

        manager.useDatabase(spec.tenantId) { db ->
            WorkspaceProvisioner.ensureTenantSchemaAndSeed(db, spec, registry)

            val catalog = queryPayloads().first {
                it["limit"]?.jsonPrimitive?.contentOrNull == "50" && !it.containsKey("filter")
            }
            val rows = (run(registry, db, catalog) as OpResult.Rows).rows

            assertEquals(5, rows.size)
            assertEquals(
                listOf("Blueberry Muffin", "Croissant", "Green Tea", "Latte", "Mineral Water"),
                rows.map { it["name"] },
            )
            // `@{item.id}` drives every row action, so the projection must carry it.
            assertTrue("rows lost their id: ${rows.first()}", rows.all { it["id"].toString().isNotBlank() })
            assertTrue("rows lost the stock badge: ${rows.first()}", rows.all { it.containsKey("stock") })
        }
    }

    @Test
    fun `the search payload narrows on name, sku and barcode`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val spec = ownerSpec()

        manager.useDatabase(spec.tenantId) { db ->
            WorkspaceProvisioner.ensureTenantSchemaAndSeed(db, spec, registry)

            val search = queryPayloads().first {
                // A `@ref` source is a JSON object, so read the name defensively.
                (it["collection"] as? JsonPrimitive)?.contentOrNull == "inventory" &&
                    it.toString().contains("\$contains")
            }
            // The card resolves its `@{...}` term before dispatch; a bare term stands in here.
            fun withTerm(term: String) =
                Json.parseToJsonElement(search.toString().replace(Regex("@\\{[^}]*}"), term)) as JsonObject
            fun skus(term: String) =
                (run(registry, db, withTerm(term)) as OpResult.Rows).rows.map { it["sku"] }

            assertEquals(listOf("LAT-01"), skus("lat"))
            assertEquals(listOf("WAT-01"), skus("0123456789043"))
            assertEquals(5, skus("").size)
        }
    }

    @Test
    fun `settled totals split by payment method`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val spec = ownerSpec()

        manager.useDatabase(spec.tenantId) { db ->
            WorkspaceProvisioner.ensureTenantSchemaAndSeed(db, spec, registry)

            // Seed ledger: paid M-Pesa 12.40, paid Card 7.20, submitted M-Pesa 21.50,
            // void Cash 3.60. Only the paid rows may reach a footer tile.
            val totals = queryPayloads().filter { payload ->
                (payload["output"] as? JsonObject)?.get("total") != null
            }
            assertEquals("the Sales footer needs one total per method", 3, totals.size)

            fun tile(variable: String): Pair<Double, Long> {
                val payload = totals.first {
                    (it["output"] as? JsonObject)!!["total"]!!.jsonPrimitive.content == variable
                }
                val row = (run(registry, db, payload) as OpResult.Row).row
                fun number(key: String): Double = when (val value = row?.get(key)) {
                    is Number -> value.toDouble()
                    else -> value.toString().toDouble()
                }
                return number("total") to number("order_count").toLong()
            }

            assertEquals(12.4, tile("owner.total_mpesa").first, 0.001)
            assertEquals(1L, tile("owner.total_mpesa").second)
            assertEquals(7.2, tile("owner.total_card").first, 0.001)
            assertEquals(1L, tile("owner.total_card").second)
            // A method with no paid order still answers one row, zeroed, instead of no row.
            assertEquals(0.0, tile("owner.total_cash").first, 0.001)
            assertEquals(0L, tile("owner.total_cash").second)
        }

        // The totals belong to the Sales footer; the POS card must not render them.
        val cards = bundle().cards.associateBy { it.name }
        val sales = cards.getValue("owner_sales").body.toString()
        val pos = cards.getValue("owner_pos").body.toString()
        listOf("mpesa", "cash", "card").forEach { key ->
            assertTrue("Sales footer is missing the $key total: $sales", sales.contains("KES @{owner.total_$key}"))
        }
        assertFalse("the POS card still renders payment totals", pos.contains("paytotals"))
    }

    @Test
    fun `stock and sales queries narrow the ledger`() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val spec = ownerSpec()

        manager.useDatabase(spec.tenantId) { db ->
            WorkspaceProvisioner.ensureTenantSchemaAndSeed(db, spec, registry)

            val payloads = queryPayloads()
            val low = payloads.first { it.toString().contains("\"\$lte\":5") }
            assertEquals(1, (run(registry, db, low) as OpResult.Rows).rows.size)

            // `receipt_no` is projected by the ledger only; the payment-filtered copies narrow
            // further, so pick the unfiltered one.
            val sales = payloads.first {
                it.toString().contains("receipt_no") && !it.toString().contains("\"\$eq\"")
            }
            val salesRows = (run(registry, db, sales) as OpResult.Rows).rows
            assertEquals(4, salesRows.size)
            assertTrue("sales rows lost the receipt number: $salesRows", salesRows.all { it["receipt_no"] != null })
            assertFalse("a draft leaked into the ledger: $salesRows", salesRows.any { it["status"] == "draft" })
        }
    }
}
