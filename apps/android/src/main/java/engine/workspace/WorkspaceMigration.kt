package engine.workspace

import android.content.Context
import engine.db.ApexKitDatabaseEngine
import engine.db.WorkspaceDatabase
import engine.db.query.QueryResultCache
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.putJsonArray
import java.io.File

/**
 * Data-driven workspace migration.
 *
 * A workspace declares where its data may come from in `workspace.json`:
 *
 * ```json
 * "migration": {
 *   "from": ["owner_pos"],
 *   "mode": "once_if_empty",
 *   "replace_seeds": true,
 *   "copy_files": true,
 *   "retire_source": "keep",
 *   "collection_map": { "inventory": "inventory" },
 *   "field_map": { "inventory": { "old_col": "new_col" } },
 *   "defaults": { "inventory": { "tax_code": "VAT16" } }
 * }
 * ```
 *
 * The engine stays domain-neutral: every noun in that block is workspace data. Rows are copied
 * by collection *name* (never by the source's numeric `collection_id`), sandbox paths are
 * rewritten, and the whole copy runs in one transaction so a failed constraint leaves the
 * source untouched and the target empty.
 */
object WorkspaceMigration {

    private const val AUDIT_TABLE = "_workspace_migrations"
    private const val MODE_ONCE_IF_EMPTY = "once_if_empty"

    data class Config(
        val from: List<String>,
        val mode: String,
        val replaceSeeds: Boolean,
        val copyFiles: Boolean,
        val retireSource: String,
        /** target collection name -> source collection name. */
        val collectionMap: Map<String, String>,
        /** target collection name -> old field -> new field. */
        val fieldMap: Map<String, Map<String, String>>,
        /** target collection name -> field -> value used when the field is missing or null. */
        val defaults: Map<String, JsonObject>
    ) {
        companion object {
            fun parse(raw: JsonObject?): Config? {
                if (raw == null) return null
                val from = raw["from"]?.jsonArray
                    ?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim() }
                    ?.filter { it.isNotEmpty() }
                    .orEmpty()
                if (from.isEmpty()) return null
                return Config(
                    from = from,
                    mode = raw.string("mode") ?: MODE_ONCE_IF_EMPTY,
                    replaceSeeds = raw.boolean("replace_seeds") ?: true,
                    copyFiles = raw.boolean("copy_files") ?: true,
                    retireSource = raw.string("retire_source") ?: "keep",
                    collectionMap = raw["collection_map"]?.jsonObject
                        ?.mapNotNull { (target, source) ->
                            (source as? JsonPrimitive)?.contentOrNull?.let { target to it }
                        }?.toMap().orEmpty(),
                    fieldMap = raw["field_map"]?.jsonObject
                        ?.mapNotNull { (target, value) ->
                            (value as? JsonObject)?.let { fields ->
                                target to fields.mapNotNull { (old, new) ->
                                    (new as? JsonPrimitive)?.contentOrNull?.let { old to it }
                                }.toMap()
                            }
                        }?.toMap().orEmpty(),
                    defaults = raw["defaults"]?.jsonObject
                        ?.mapNotNull { (target, value) -> (value as? JsonObject)?.let { target to it } }
                        ?.toMap().orEmpty()
                )
            }
        }
    }

    data class Outcome(
        val sourceId: String,
        val targetId: String,
        val recordCounts: Map<String, Int>,
        val retireSource: String
    )

    /** The first configured source whose database exists on this device. */
    fun firstAvailableSource(context: Context, raw: JsonObject?): String? {
        val config = Config.parse(raw) ?: return null
        return config.from.firstOrNull { sourceId ->
            sourceId.isNotBlank() && context.getDatabasePath("workspace_$sourceId.db").exists()
        }
    }

    /**
     * True when the target is empty and has no audit row for either endpoint. Once a migration
     * has run, later updates to the target workspace only sync schema/seed; they never re-copy.
     */
    fun shouldRun(
        target: WorkspaceDatabase,
        config: Config,
        targetId: String,
        sourceId: String
    ): Boolean {
        if (config.mode != MODE_ONCE_IF_EMPTY) return false
        ensureAuditTable(target)
        if (hasAuditRow(target, sourceId, targetId)) return false
        return targetRecordCount(target) == 0L
    }

    fun run(
        target: WorkspaceDatabase,
        targetId: String,
        targetCollections: List<JsonObject>,
        config: Config,
        sourceId: String,
        source: WorkspaceDatabase,
        context: Context,
        filesDir: File = context.filesDir,
        now: Long = System.currentTimeMillis()
    ): Outcome {
        val sourceEngine = ApexKitDatabaseEngine(source.driver)
        val rowsByCollection = LinkedHashMap<String, List<SourceRow>>()
        for (collection in targetCollections) {
            val targetName = collection.string("name") ?: continue
            val sourceName = config.collectionMap[targetName] ?: targetName
            val sourceCollection = sourceEngine.getCollection(sourceName) ?: continue
            rowsByCollection[sourceName] = readRows(source, sourceCollection.id)
        }
        val outcome = copyInto(
            target = target,
            targetId = targetId,
            targetCollections = targetCollections,
            config = config,
            sourceId = sourceId,
            rowsByCollection = rowsByCollection,
            filesDir = filesDir,
            now = now
        )
        if (config.copyFiles) copySandboxFiles(filesDir, sourceId, targetId)
        return outcome
    }

    /**
     * The shared copy step for a live source database and a cross-device snapshot. Rows are
     * keyed by their source collection name; the transform, seed ordering, audit row and
     * id-sequence sync are identical for both inputs.
     */
    internal fun copyInto(
        target: WorkspaceDatabase,
        targetId: String,
        targetCollections: List<JsonObject>,
        config: Config,
        sourceId: String,
        rowsByCollection: Map<String, List<SourceRow>>,
        filesDir: File,
        now: Long = System.currentTimeMillis()
    ): Outcome {
        ensureAuditTable(target)
        val targetEngine = ApexKitDatabaseEngine(target.driver)

        // Strip every seed while copying. Seeding first would allocate numeric ids that collide
        // with the source's numeric ids; seeds for collections with no source rows are inserted
        // after the copy and after `_record_id_sequence` has been advanced.
        val importCollections = if (config.replaceSeeds) {
            targetCollections.map { JsonObject(it - "seed") }
        } else {
            targetCollections
        }

        val counts = LinkedHashMap<String, Int>()
        target.driver.beginTransaction()
        try {
            targetEngine.importTenantSchemaJson(
                buildJsonObject {
                    putJsonArray("collections") { importCollections.forEach { add(it) } }
                }.toString()
            )

            for (collection in targetCollections) {
                val targetName = collection.string("name") ?: continue
                val sourceName = config.collectionMap[targetName] ?: targetName
                if (targetEngine.getCollection(targetName) == null) continue
                val rows = rowsByCollection[sourceName] ?: rowsByCollection[targetName].orEmpty()
                rows.forEach { row ->
                    val data = transform(
                        data = row.data,
                        config = config,
                        targetName = targetName,
                        sourceId = sourceId,
                        targetId = targetId
                    )
                    targetEngine.importRecord(
                        collectionName = targetName,
                        id = row.id,
                        data = data,
                        created = row.created,
                        updated = row.updated
                    )
                }
                counts[targetName] = rows.size
            }

            syncRecordIdSequence(target)

            if (config.replaceSeeds) {
                for (collection in targetCollections) {
                    val name = collection.string("name") ?: continue
                    if ((counts[name] ?: 0) > 0) continue
                    val seeds = collection["seed"]?.jsonArray ?: continue
                    seeds.mapNotNull { it as? JsonObject }.forEach seedLoop@{ seed ->
                        val seedId = (seed["id"] as? JsonPrimitive)?.contentOrNull
                        if (seedId != null && targetEngine.hasRecord(seedId)) return@seedLoop
                        targetEngine.insertRecord(name, seed)
                    }
                }
            }

            insertAuditRow(target, sourceId, targetId, now, counts)
            target.driver.setTransactionSuccessful()
        } finally {
            target.driver.endTransaction()
        }

        targetEngine.ensureIndexes(targetEngine.listCollections())
        QueryResultCache.invalidate(targetId)
        migrateOfflineCache(filesDir, sourceId, targetId)
        return Outcome(sourceId, targetId, counts, config.retireSource)
    }

    data class SourceRow(
        val id: String,
        val data: JsonObject,
        val created: String,
        val updated: String
    )

    internal fun readRows(source: WorkspaceDatabase, collectionId: Long): List<SourceRow> {
        val rows = mutableListOf<SourceRow>()
        source.driver.executeQuery(
            null,
            "SELECT id, data, created, updated FROM records WHERE collection_id = ? ORDER BY id ASC",
            1
        ) { bindLong(0, collectionId) }.use { cursor ->
            while (cursor.next().value) {
                val id = cursor.getString(0) ?: continue
                val raw = cursor.getString(1) ?: "{}"
                val data = runCatching { Json.parseToJsonElement(raw).jsonObject }
                    .getOrElse { JsonObject(emptyMap()) }
                rows += SourceRow(
                    id = id,
                    data = data,
                    created = cursor.getString(2) ?: "",
                    updated = cursor.getString(3) ?: ""
                )
            }
        }
        return rows
    }

    private fun transform(
        data: JsonObject,
        config: Config,
        targetName: String,
        sourceId: String,
        targetId: String
    ): JsonObject {
        val renames = config.fieldMap[targetName].orEmpty()
        val renamed = LinkedHashMap<String, JsonElement>()
        data.forEach { (key, value) ->
            val newKey = renames[key] ?: key
            if (!renamed.containsKey(newKey)) renamed[newKey] = value
        }
        config.defaults[targetName]?.forEach { (key, value) ->
            if (renamed[key] == null || renamed[key] is JsonNull) renamed[key] = value
        }
        val rewritten = renamed.mapValues { (_, value) -> rewritePaths(value, sourceId, targetId) }
        return JsonObject(rewritten)
    }

    /** Rewrites `workspaces/<source>/` inside every string, including packed JSON payloads. */
    private fun rewritePaths(value: JsonElement, sourceId: String, targetId: String): JsonElement =
        when (value) {
            is JsonPrimitive -> {
                if (value.isString) {
                    JsonPrimitive(value.content.replace("workspaces/$sourceId/", "workspaces/$targetId/"))
                } else {
                    value
                }
            }
            is JsonArray -> JsonArray(value.map { rewritePaths(it, sourceId, targetId) })
            is JsonObject -> JsonObject(value.mapValues { (_, item) -> rewritePaths(item, sourceId, targetId) })
        }

    private fun syncRecordIdSequence(target: WorkspaceDatabase) {
        val maxNumeric = target.driver.executeQuery(
            null,
            "SELECT COALESCE(MAX(CAST(id AS INTEGER)), 0) FROM records " +
                "WHERE id GLOB '[0-9]*' AND id NOT GLOB '*[^0-9]*'",
            0
        ).use { cursor -> if (cursor.next().value) cursor.getLong(0) ?: 0L else 0L }
        if (maxNumeric <= 0L) return
        target.driver.executeUpdate(
            null,
            "INSERT OR IGNORE INTO _record_id_sequence (id) VALUES (?)",
            1
        ) { bindLong(0, maxNumeric) }
    }

    private fun copySandboxFiles(filesDir: File, sourceId: String, targetId: String) {
        val sourceDir = File(filesDir, "workspaces/$sourceId")
        if (!sourceDir.isDirectory) return
        val targetDir = File(filesDir, "workspaces/$targetId")
        sourceDir.walkTopDown().forEach { entry ->
            val relative = entry.relativeTo(sourceDir)
            if (relative.path.isEmpty()) return@forEach
            val destination = File(targetDir, relative.path)
            if (entry.isDirectory) {
                destination.mkdirs()
            } else if (!destination.exists()) {
                destination.parentFile?.mkdirs()
                runCatching { entry.copyTo(destination, overwrite = false) }
            }
        }
    }

    private fun migrateOfflineCache(filesDir: File, sourceId: String, targetId: String) {
        val source = File(filesDir, "offline_cache/$sourceId.json")
        if (!source.isFile) return
        val target = File(filesDir, "offline_cache/$targetId.json")
        if (!target.exists()) {
            target.parentFile?.mkdirs()
            runCatching { source.copyTo(target, overwrite = false) }
        }
    }

    private fun ensureAuditTable(target: WorkspaceDatabase) {
        target.driver.executeUpdate(
            null,
            """
            CREATE TABLE IF NOT EXISTS $AUDIT_TABLE (
                source_id    TEXT PRIMARY KEY,
                target_id    TEXT NOT NULL,
                migrated_at  INTEGER NOT NULL,
                record_counts TEXT NOT NULL
            )
            """.trimIndent(),
            0
        )
    }

    private fun hasAuditRow(target: WorkspaceDatabase, sourceId: String, targetId: String): Boolean =
        target.driver.executeQuery(
            null,
            "SELECT 1 FROM $AUDIT_TABLE WHERE source_id = ? OR target_id = ? LIMIT 1",
            2
        ) {
            bindString(0, sourceId)
            bindString(1, targetId)
        }.use { it.next().value }

    private fun insertAuditRow(
        target: WorkspaceDatabase,
        sourceId: String,
        targetId: String,
        now: Long,
        counts: Map<String, Int>
    ) {
        val countsJson = JsonObject(counts.mapValues { (_, value) -> JsonPrimitive(value) }).toString()
        target.driver.executeUpdate(
            null,
            "INSERT OR REPLACE INTO $AUDIT_TABLE (source_id, target_id, migrated_at, record_counts) VALUES (?, ?, ?, ?)",
            4
        ) {
            bindString(0, sourceId)
            bindString(1, targetId)
            bindLong(2, now)
            bindString(3, countsJson)
        }
    }

    private fun targetRecordCount(target: WorkspaceDatabase): Long =
        target.driver.executeQuery(null, "SELECT COUNT(*) FROM records", 0)
            .use { cursor -> if (cursor.next().value) cursor.getLong(0) ?: 0L else 0L }

    private fun JsonObject.string(key: String): String? =
        (this[key] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }

    private fun JsonObject.boolean(key: String): Boolean? =
        (this[key] as? JsonPrimitive)?.booleanOrNull
}
