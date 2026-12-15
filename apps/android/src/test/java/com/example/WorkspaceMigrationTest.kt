package com.example

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.example.enginehost.TenantWorkspaceSpec
import com.example.enginehost.WorkspaceProvisioner
import engine.db.ApexKitDatabaseEngine
import engine.db.EngineRegistry
import engine.db.OpResult
import engine.db.WorkspaceDatabase
import engine.db.WorkspaceDriverFactory
import engine.db.WorkspaceManager
import engine.workspace.WorkspaceMigration
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

/**
 * The migration contract is data (`workspace.json`), so these tests drive it through the same
 * provisioning entry point the app uses: a source workspace populated with real rows and media,
 * then a target bundle that adds a collection, renames a field, defaults a required field and
 * replaces seeds.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class WorkspaceMigrationTest {

    private val json = Json { ignoreUnknownKeys = true }

    private data class Fixture(
        val context: Context,
        val registry: EngineRegistry,
        val source: WorkspaceDatabase,
        val target: WorkspaceDatabase,
        val sourceId: String,
        val targetId: String,
        val sourceSpec: TenantWorkspaceSpec,
        val targetSpec: TenantWorkspaceSpec
    )

    private fun fixture(
        addTargetSchema: (List<JsonObject>) -> List<JsonObject> = { it },
        migration: JsonObject = migrationJson()
    ): Fixture = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val manager = WorkspaceManager(WorkspaceDriverFactory(context))
        val registry = EngineRegistry()
        val suffix = System.nanoTime().toString().takeLast(9)
        val sourceId = "migsrc_$suffix"
        val targetId = "migtgt_$suffix"
        val base = WorkspaceProvisioner.defaultWorkspaces.first { it.tenantId == "owner_pos" }

        val sourceCollections = addField(
            base.collections,
            collection = "inventory",
            field = "old_col",
            definition = field("string", uid = "f_old_col")
        )
        val sourceSpec = base.copy(
            tenantId = sourceId,
            displayName = "Migration Source",
            collections = sourceCollections,
            migration = null
        )
        val targetCollections = addTargetSchema(
            addField(
                addField(
                    base.collections,
                    collection = "inventory",
                    field = "new_col",
                    definition = field("string", uid = "f_new_col")
                ),
                collection = "inventory",
                field = "tax_code",
                definition = field("string", uid = "f_tax_code", required = true)
            ) + customerCollection()
        )
        val targetSpec = base.copy(
            tenantId = targetId,
            displayName = "Migration Target",
            collections = targetCollections,
            migration = JsonObject(
                migration + ("from" to JsonArray(listOf(JsonPrimitive(sourceId))))
            )
        )

        val source = WorkspaceDatabase(manager.getDriver(sourceId))
        val target = WorkspaceDatabase(manager.getDriver(targetId))
        WorkspaceProvisioner.ensureTenantSchemaAndSeed(source, sourceSpec, registry)

        Fixture(context, registry, source, target, sourceId, targetId, sourceSpec, targetSpec)
    }

    @Test
    fun migrationCopiesRecordsRewritesPathsAndKeepsNewSeeds() {
        val f = fixture()
        val media = File(f.context.filesDir, "workspaces/${f.sourceId}/media").apply { mkdirs() }
        media.resolve("item.jpg").writeBytes(byteArrayOf(1, 2, 3, 4))

        val sourceInventory = ApexKitDatabaseEngine(f.source.driver)
        val sourceCount = sourceInventory.countRecords("inventory")
        val sourceOrders = sourceInventory.countRecords("orders")
        val sourceLines = sourceInventory.countRecords("order_lines")

        f.registry.insert(
            f.source, f.sourceId, "inventory",
            buildJsonObject {
                put("sku", "CUSTOM-1")
                put("name", "Client item")
                put("price", 19.5)
                put("stock", 7)
                put("old_col", "renamed-value")
                put("photo_url", "file://${f.context.filesDir}/workspaces/${f.sourceId}/media/item.jpg")
            }
        )
        f.registry.insert(
            f.source, f.sourceId, "orders",
            buildJsonObject {
                put("status", "paid")
                put("total", 19.5)
                put("receipt_no", "R-CUSTOM-1")
            }
        )
        f.registry.insert(
            f.source, f.sourceId, "order_lines",
            buildJsonObject {
                put("order_id", "1")
                put("sku", "CUSTOM-1")
                put("item_name", "Client item")
                put("unit_price", 19.5)
                put("quantity", 1)
            }
        )

        val outcome = WorkspaceProvisioner.ensureTenantSchemaAndSeed(
            db = f.target,
            spec = f.targetSpec,
            registry = f.registry,
            sourceDb = f.source,
            sourceId = f.sourceId,
            context = f.context
        )
        assertNotNull(outcome)
        assertEquals(f.sourceId, outcome!!.sourceId)
        assertEquals((sourceCount + 1).toInt(), outcome.recordCounts["inventory"])

        val targetEngine = ApexKitDatabaseEngine(f.target.driver)
        assertEquals(sourceCount + 1, targetEngine.countRecords("inventory"))
        assertEquals(sourceOrders + 1, targetEngine.countRecords("orders"))
        assertEquals(sourceLines + 1, targetEngine.countRecords("order_lines"))

        val migrated = dataFor(f.target, "inventory", "sku", "CUSTOM-1")
        assertNotNull(migrated)
        assertEquals("renamed-value", migrated!!.string("new_col"))
        assertNull(migrated["old_col"])
        assertEquals("VAT16", migrated.string("tax_code"))
        assertTrue(
            "photo path must move with the workspace: ${migrated.string("photo_url")}",
            migrated.string("photo_url")!!.contains("workspaces/${f.targetId}/media/item.jpg")
        )
        assertTrue(File(f.context.filesDir, "workspaces/${f.targetId}/media/item.jpg").isFile)

        // A collection that has no source counterpart keeps its seed rows.
        assertEquals(1L, targetEngine.countRecords("customers"))
        val customer = dataFor(f.target, "customers", "full_name", "Demo Customer")
        assertEquals("Demo Customer", customer!!.string("full_name"))

        // The sequence was advanced past the copied numeric ids, so the next insert is free.
        val inserted = f.registry.execute(
            "db.insert",
            f.target,
            f.targetId,
            buildJsonObject {
                put("collection", "inventory")
                putJsonObject("data") {
                    put("sku", "POST-MIGRATION-1")
                    put("name", "After migration")
                    put("tax_code", "VAT16")
                }
            }
        )
        assertTrue("insert after migration failed: $inserted", inserted is OpResult.RowId)
    }

    @Test
    fun secondProvisionIsIdempotentAndLaterSchemaUpdateAddsCollectionsOnly() {
        val f = fixture()
        f.registry.insert(
            f.source, f.sourceId, "inventory",
            buildJsonObject {
                put("sku", "CUSTOM-2")
                put("name", "Idempotent item")
                put("old_col", "kept")
            }
        )
        WorkspaceProvisioner.ensureTenantSchemaAndSeed(
            f.target, f.targetSpec, f.registry, f.source, f.sourceId, f.context
        )
        val engine = ApexKitDatabaseEngine(f.target.driver)
        val inventoryBefore = engine.countRecords("inventory")
        val ordersBefore = engine.countRecords("orders")

        // A restart must not re-run the copy.
        val second = WorkspaceProvisioner.ensureTenantSchemaAndSeed(
            f.target, f.targetSpec, f.registry, f.source, f.sourceId, f.context
        )
        assertNull(second)
        assertEquals(inventoryBefore, engine.countRecords("inventory"))
        assertEquals(ordersBefore, engine.countRecords("orders"))
        assertEquals(1L, auditRows(f.target))

        // A later bundle update adds a collection; records stay put.
        val updated = f.targetSpec.copy(
            collections = f.targetSpec.collections + extraCollection("client_notes")
        )
        val third = WorkspaceProvisioner.ensureTenantSchemaAndSeed(
            f.target, updated, f.registry, f.source, f.sourceId, f.context
        )
        assertNull(third)
        assertNotNull(engine.getCollection("client_notes"))
        assertEquals(inventoryBefore, engine.countRecords("inventory"))
        assertEquals(1L, auditRows(f.target))
    }


    @Test
    fun missingRequiredFieldAbortsInsteadOfWritingAPartialTarget() {
        val f = fixture(
            addTargetSchema = { collections ->
                addField(
                    collections,
                    collection = "inventory",
                    field = "must_have",
                    definition = field("string", uid = "f_must_have", required = true)
                )
            }
        )
        val result = runCatching {
            WorkspaceProvisioner.ensureTenantSchemaAndSeed(
                f.target, f.targetSpec, f.registry, f.source, f.sourceId, f.context
            )
        }
        assertTrue("a required target field without a default must abort", result.isFailure)
        assertEquals(0L, ApexKitDatabaseEngine(f.target.driver).countRecords("inventory"))
        assertEquals(0L, auditRows(f.target))
    }

    @Test
    fun uniqueConstraintFailureRollsBackTargetAndLeavesSourceUntouched() {
        val f = fixture(
            addTargetSchema = { collections ->
                addField(
                    collections,
                    collection = "inventory",
                    field = "unique_code",
                    definition = field("string", uid = "f_unique_code", unique = true)
                )
            },
            migration = migrationJson(
                defaults = buildJsonObject {
                    putJsonObject("inventory") {
                        put("tax_code", "VAT16")
                        put("unique_code", "SAME-FOR-EVERY-ROW")
                    }
                }
            )
        )
        f.registry.insert(
            f.source, f.sourceId, "inventory",
            buildJsonObject {
                put("sku", "ROLLBACK-1")
                put("name", "Rollback item")
            }
        )
        val sourceEngine = ApexKitDatabaseEngine(f.source.driver)
        val sourceCount = sourceEngine.countRecords("inventory")

        val result = runCatching {
            WorkspaceProvisioner.ensureTenantSchemaAndSeed(
                f.target, f.targetSpec, f.registry, f.source, f.sourceId, f.context
            )
        }
        assertTrue("migration must fail on the duplicate unique value", result.isFailure)

        val targetEngine = ApexKitDatabaseEngine(f.target.driver)
        assertEquals(0L, targetEngine.countRecords("inventory"))
        assertEquals(0L, targetEngine.countRecords("orders"))
        assertEquals(0L, auditRows(f.target))
        assertEquals("source rows must survive a failed migration", sourceCount, sourceEngine.countRecords("inventory"))
    }


    @Test
    fun crossDeviceSnapshotImportsThroughTheSameTransform() {
        val f = fixture()
        val media = File(f.context.filesDir, "workspaces/${f.sourceId}/media").apply { mkdirs() }
        media.resolve("receipt.jpg").writeBytes(byteArrayOf(9, 8, 7))
        f.registry.insert(
            f.source, f.sourceId, "inventory",
            buildJsonObject {
                put("sku", "SNAPSHOT-1")
                put("name", "Snapshot item")
                put("old_col", "from-snapshot")
                put("photo_url", "file://${f.context.filesDir}/workspaces/${f.sourceId}/media/receipt.jpg")
            }
        )

        val key = engine.workspace.WorkspaceCipher.keyFrom(
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
        )
        val bytes = engine.workspace.WorkspaceDataSnapshot.export(
            sourceId = f.sourceId,
            db = f.source,
            filesDir = f.context.filesDir,
            key = key
        )
        val config = WorkspaceMigration.Config.parse(f.targetSpec.migration)!!
        val outcome = engine.workspace.WorkspaceDataSnapshot.import(
            bytes = bytes,
            key = key,
            target = f.target,
            targetId = f.targetId,
            targetCollections = f.targetSpec.collections,
            config = config,
            context = f.context
        )

        assertEquals(f.sourceId, outcome.sourceId)
        val migrated = dataFor(f.target, "inventory", "sku", "SNAPSHOT-1")
        assertNotNull(migrated)
        assertEquals("from-snapshot", migrated!!.string("new_col"))
        assertEquals("VAT16", migrated.string("tax_code"))
        assertTrue(
            migrated.string("photo_url")!!.contains("workspaces/${f.targetId}/media/receipt.jpg")
        )
        assertTrue(File(f.context.filesDir, "workspaces/${f.targetId}/media/receipt.jpg").isFile)
    }

    private fun migrationJson(
        defaults: JsonObject = buildJsonObject {
            putJsonObject("inventory") { put("tax_code", "VAT16") }
        }
    ): JsonObject =
        buildJsonObject {
            putJsonArray("from") { add(JsonPrimitive("owner_pos")) }
            put("mode", "once_if_empty")
            put("replace_seeds", true)
            put("copy_files", true)
            put("retire_source", "keep")
            putJsonObject("field_map") {
                putJsonObject("inventory") { put("old_col", "new_col") }
            }
            put("defaults", defaults)
        }

    private fun field(
        type: String,
        uid: String,
        required: Boolean = false,
        unique: Boolean = false
    ): JsonObject = buildJsonObject {
        put("type", type)
        put("uid", uid)
        if (required) put("required", true)
        if (unique) put("unique", true)
    }

    private fun addField(
        collections: List<JsonObject>,
        collection: String,
        field: String,
        definition: JsonObject
    ): List<JsonObject> = collections.map { col ->
        if (col.string("name") != collection) return@map col
        val schema = col["schema"]!!.jsonObject
        val fields = schema["fields"]!!.jsonObject
        JsonObject(col + ("schema" to JsonObject(schema + ("fields" to JsonObject(fields + (field to definition))))))
    }

    private fun customerCollection(): JsonObject = buildJsonObject {
        put("id", 801)
        put("name", "customers")
        putJsonObject("schema") {
            putJsonObject("fields") {
                putJsonObject("full_name") {
                    put("type", "string")
                    put("uid", "f_customer_name")
                    put("required", true)
                }
                putJsonObject("phone") {
                    put("type", "string")
                    put("uid", "f_customer_phone")
                }
            }
        }
        putJsonArray("seed") {
            add(buildJsonObject { put("full_name", "Demo Customer") })
        }
    }

    private fun extraCollection(name: String): JsonObject = buildJsonObject {
        put("id", 802)
        put("name", name)
        putJsonObject("schema") {
            putJsonObject("fields") {
                putJsonObject("note") {
                    put("type", "string")
                    put("uid", "f_${name}_note")
                }
            }
        }
        putJsonArray("seed") {
            add(buildJsonObject { put("note", "seed") })
        }
    }

    private fun dataFor(
        db: WorkspaceDatabase,
        collection: String,
        field: String,
        value: String
    ): JsonObject? {
        val collectionId = ApexKitDatabaseEngine(db.driver).getCollection(collection)?.id ?: return null
        return db.driver.executeQuery(
            null,
            "SELECT data FROM records WHERE collection_id = ? AND json_extract(data, '$.$field') = ? LIMIT 1",
            2
        ) {
            bindLong(0, collectionId)
            bindString(1, value)
        }.use { cursor ->
            if (!cursor.next().value) return@use null
            val raw = cursor.getString(0) ?: return@use null
            runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull()
        }
    }

    private fun auditRows(db: WorkspaceDatabase): Long =
        db.driver.executeQuery(null, "SELECT COUNT(*) FROM _workspace_migrations", 0)
            .use { cursor -> if (cursor.next().value) cursor.getLong(0) ?: 0L else 0L }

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

    private fun JsonObject.string(key: String): String? =
        (this[key] as? JsonPrimitive)?.contentOrNull
}
