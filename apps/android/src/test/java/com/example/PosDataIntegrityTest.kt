package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.example.enginehost.WorkspaceProvisioner
import engine.db.ApexKitDatabaseEngine
import engine.db.EngineRegistry
import engine.db.OpResult
import engine.db.SchemaOps
import engine.db.WorkspaceDatabase
import engine.db.WorkspaceDriverFactory
import engine.db.WorkspaceManager
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The kiosk's write and read paths, at the boundary where an untyped card payload meets a typed
 * collection.
 *
 * A 13-digit barcode is digit-only, so `resolveJsonExpressions` hands it over as a JSON number.
 * Stored that way, `json_extract(...)` returns INTEGER and `INTEGER = 'text'` is false — a scan
 * of an item that is on the shelf reports "Not in catalog". The same round-trip through
 * `getString` + `toDouble` turned a 20-digit barcode into `8.92540213742479E19`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class PosDataIntegrityTest {

    private val json = Json { ignoreUnknownKeys = true }

    private fun ownerSpec() =
        WorkspaceProvisioner.defaultWorkspaces.first { it.tenantId == "owner_pos" }

    private fun withKiosk(block: (EngineRegistry, WorkspaceDatabase, ApexKitDatabaseEngine) -> Unit) =
        runBlocking {
            val context = ApplicationProvider.getApplicationContext<Context>()
            val manager = WorkspaceManager(WorkspaceDriverFactory(context))
            val registry = EngineRegistry()
            val spec = ownerSpec()
            manager.useDatabase(spec.tenantId) { db ->
                WorkspaceProvisioner.ensureTenantSchemaAndSeed(db, spec, registry)
                block(registry, db, ApexKitDatabaseEngine(db.driver))
            }
        }

    private fun EngineRegistry.insert(
        db: WorkspaceDatabase,
        tenant: String,
        collection: String,
        data: JsonObject
    ): String = when (val result = execute("db.insert", db, tenant, buildJsonObject {
        put("collection", collection)
        put("data", data)
    })) {
        is OpResult.RowId -> result.id
        else -> error("insert returned ${result::class.simpleName}")
    }

    private fun EngineRegistry.rows(
        db: WorkspaceDatabase,
        tenant: String,
        collection: String
    ): List<Map<String, Any?>> = when (val result = execute("db.query", db, tenant, buildJsonObject {
        put("collection", collection)
        put("limit", 100)
    })) {
        is OpResult.Rows -> result.rows
        else -> error("query returned ${result::class.simpleName}")
    }

    private fun Map<String, Any?>.text(key: String): String? = when (val value = this[key]) {
        null -> null
        is JsonElement -> (value as? JsonPrimitive)?.contentOrNull
        else -> value.toString()
    }

    @Test
    fun `digit-only barcode is stored and read back as text`() = withKiosk { registry, db, _ ->
        // What `resolveJsonExpressions` produces for `@{item.barcode}`: a JSON number, not a string.
        val numericPayload = json.parseToJsonElement(
            """{"name":"EAN Thirteen","sku":6161113781843,"barcode":6161105421405,"price":120,"stock":7}"""
        ).jsonObject
        val twentyDigits = json.parseToJsonElement(
            """{"name":"Long Barcode","sku":89254021374247900000,"barcode":89254021374247900000,"price":80,"stock":3}"""
        ).jsonObject

        registry.insert(db, "owner_pos", "inventory", numericPayload)
        registry.insert(db, "owner_pos", "inventory", twentyDigits)

        val rows = registry.rows(db, "owner_pos", "inventory")
            .filter { it.text("name") == "EAN Thirteen" || it.text("name") == "Long Barcode" }
        assertEquals(2, rows.size)

        val ean = rows.first { it.text("name") == "EAN Thirteen" }
        assertEquals("6161105421405", ean.text("barcode"))
        assertEquals("6161113781843", ean.text("sku"))
        assertTrue("the barcode must be stored as text, not a number: $ean", ean["barcode"] is String)
        assertTrue("price must stay numeric: $ean", ean["price"] is Number)

        val long = rows.first { it.text("name") == "Long Barcode" }
        assertEquals("89254021374247900000", long.text("barcode"))
        assertTrue("a 20-digit barcode must not become scientific notation: $long", !long.text("barcode")!!.contains("E"))
    }

    @Test
    fun `scan lookup resolves a barcode that was written as a number`() = withKiosk { registry, db, engine ->
        registry.insert(db, "owner_pos", "inventory", json.parseToJsonElement(
            """{"name":"Green Tea","sku":6161105421405,"barcode":6161105421405,"price":120,"stock":7}"""
        ).jsonObject)

        val hit = SchemaOps.lookup(engine, "inventory", "6161105421405")
        assertNotNull("a scanned barcode must find its item", hit)
        assertEquals("Green Tea", hit!!["name"]?.jsonPrimitive?.contentOrNull)
        assertEquals("6161105421405", hit["barcode"]?.jsonPrimitive?.contentOrNull)
    }

    @Test
    fun `scan lookup still finds a row written before types were coerced`() = withKiosk { _, db, engine ->
        // A row from an existing handset: the barcode is a JSON number, as the old write path left it.
        db.driver.executeUpdate(
            null,
            "INSERT INTO records (id, collection_id, data, created, updated) " +
                "SELECT 'legacy-1', id, ?, '0', '0' FROM collections WHERE name = 'inventory'",
            1
        ) {
            bindString(0, """{"name":"Legacy Row","sku":6161105421405,"barcode":6161105421405}""")
        }

        val hit = SchemaOps.lookup(engine, "inventory", "6161105421405")
        assertNotNull("a numeric-stored barcode must still match the scanned text", hit)
        assertEquals("Legacy Row", hit!!["name"]?.jsonPrimitive?.contentOrNull)
    }

    private fun appendLine(
        registry: EngineRegistry,
        db: WorkspaceDatabase,
        parentId: String,
        sku: String,
        quantity: Int
    ): OpResult = registry.execute("db.append_child", db, "owner_pos", buildJsonObject {
        put("collection", "order_lines")
        put("parent_id", parentId)
        put("data", buildJsonObject {
            put("sku", sku)
            put("name", "Green Tea")
            put("price", 120)
            put("quantity", quantity)
        })
    })

    private fun newOrder(registry: EngineRegistry, db: WorkspaceDatabase): String =
        registry.insert(db, "owner_pos", "orders", json.parseToJsonElement(
            """{"customer_name":"Walk-in","status":"draft","total":0,"payment_method":"Cash"}"""
        ).jsonObject)

    @Test
    fun `append child survives a unique index the schema no longer declares`() = withKiosk { registry, db, engine ->
        val orderId = newOrder(registry, db)
        assertTrue(appendLine(registry, db, orderId, "6161105421405", 1) is OpResult.Row)

        // An index from an older layout: `order_lines` declares no unique field, so this index is
        // not in the desired set and every second line with the same quantity would be rejected.
        db.driver.executeUpdate(
            null,
            "CREATE UNIQUE INDEX idx_u_1_quantity ON records (collection_id, json_extract(data, '$.quantity'))",
            0
        )

        engine.ensureIndexes(engine.listCollections())

        val second = appendLine(registry, db, orderId, "6161113781843", 1)
        assertTrue("append_child returned ${second::class.simpleName}", second is OpResult.Row)
        val lines = registry.rows(db, "owner_pos", "order_lines").mapNotNull { it.text("sku") }
        assertTrue("both lines must be written: $lines", lines.containsAll(listOf("6161105421405", "6161113781843")))
    }

    private fun maxNumericId(db: WorkspaceDatabase): Long =
        db.driver.executeQuery(
            null,
            "SELECT COALESCE(MAX(CAST(id AS INTEGER)), 0) FROM records " +
                "WHERE id GLOB '[0-9]*' AND id NOT GLOB '*[^0-9]*'",
            0
        ).use { cursor -> if (cursor.next().value) cursor.getLong(0) ?: 0L else 0L }

    @Test
    fun `a generated id never collides with a row that already holds it`() = withKiosk { registry, db, _ ->
        val explicitId = (maxNumericId(db) + 1).toString()
        registry.insert(db, "owner_pos", "inventory", json.parseToJsonElement(
            """{"id":"$explicitId","name":"Explicit Row","sku":"TEST-EXPLICIT","barcode":"700000000001","price":10,"stock":1}"""
        ).jsonObject)

        // A sequence that lags the rows is what turned a legal insert into
        // "Unique constraint violation on collection 'order_lines'": the generated id was taken.
        db.driver.executeUpdate(null, "DELETE FROM _record_id_sequence", 0)
        runCatching {
            db.driver.executeUpdate(null, "UPDATE sqlite_sequence SET seq = 0 WHERE name = '_record_id_sequence'", 0)
        }

        val id = registry.insert(db, "owner_pos", "inventory", json.parseToJsonElement(
            """{"name":"Fresh Row","sku":"TEST-FRESH","barcode":"700000000002","price":10,"stock":1}"""
        ).jsonObject)
        assertTrue("allocated id '$id' collides with the explicit '$explicitId'", id != explicitId)
        assertTrue(registry.rows(db, "owner_pos", "inventory").any { it.text("name") == "Fresh Row" })
    }
}
