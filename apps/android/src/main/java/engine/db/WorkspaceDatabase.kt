package engine.db

import engine.sqlite.SqlDriver
import engine.sqlite.SqlSchema

data class OpLogEntry(
    val id: Long,
    val ts: Long,
    val op: String,
    val durationMs: Long,
    val rowcount: Long?,
    val error: String?
)

data class PendingSyncEntry(
    val id: Long,
    val clientUuid: String,
    val op: String,
    val payload: String,
    val createdAt: Long,
    val attempts: Long,
    val lastError: String?
)

data class CachedSchemaVersion(
    val versionId: Long,
    val schemaVersion: String,
    val jti: String,
    val signedEnvelope: String,
    val verifiedPayload: String,
    val receivedAt: Long,
    val isActive: Boolean,
    val summary: String
) {
    val changeSummary: String get() = summary
    val envelopeJti: String get() = jti
    val divkitJson: String get() = verifiedPayload
}

class WorkspaceDatabase(val driver: SqlDriver) {

    val queries = GenericDatabaseQueries(driver)

    /** Alias used by the sync engine and UI telemetry. */
    val workspaceQueries: GenericDatabaseQueries get() = queries

    object Schema : SqlSchema {
        override val version: Long = 6L

        override fun create(driver: SqlDriver) {
            // 1. Collections Store
            driver.executeUpdate(
                null,
                """
                CREATE TABLE IF NOT EXISTS collections (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL UNIQUE,
                    schema TEXT,
                    index_key TEXT UNIQUE
                )
                """.trimIndent(),
                0
            )

            // 2. Generic JSON Records Store. `id` is a globally-unique TEXT key so
            //    supplied identifiers (e.g. "customer_abc") and generated numeric ones
            //    share one representation.
            driver.executeUpdate(
                null,
                """
                CREATE TABLE IF NOT EXISTS records (
                    id TEXT PRIMARY KEY,
                    collection_id INTEGER NOT NULL,
                    data TEXT NOT NULL,
                    created TEXT NOT NULL,
                    updated TEXT NOT NULL,
                    FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE
                )
                """.trimIndent(),
                0
            )
            driver.executeUpdate(
                null,
                "CREATE INDEX IF NOT EXISTS idx_records_collection ON records(collection_id, id DESC)",
                0
            )

            // 3. Registry of schema-generated expression indexes. Uniqueness and JSON
            //    query acceleration are enforced by SQLite indexes, not a shadow table.
            driver.executeUpdate(
                null,
                """
                CREATE TABLE IF NOT EXISTS _applied_indexes (
                    index_name    TEXT PRIMARY KEY,
                    collection_id INTEGER NOT NULL,
                    kind          TEXT NOT NULL,
                    fields        TEXT NOT NULL
                )
                """.trimIndent(),
                0
            )

            // 4. Fallback TEXT id generator (AUTOINCREMENT needs an INTEGER key).
            driver.executeUpdate(
                null,
                """
                CREATE TABLE IF NOT EXISTS _record_id_sequence (
                    id INTEGER PRIMARY KEY AUTOINCREMENT
                )
                """.trimIndent(),
                0
            )

            // 5. Inter-Record Relational Linkages. Endpoints are TEXT record ids with
            //    FK cascades, so deleting a record removes its relation rows atomically.
            driver.executeUpdate(
                null,
                """
                CREATE TABLE IF NOT EXISTS _relations (
                    id            INTEGER PRIMARY KEY AUTOINCREMENT,
                    origin_rec_id TEXT NOT NULL,
                    target_rec_id TEXT NOT NULL,
                    properties    TEXT,
                    FOREIGN KEY (origin_rec_id) REFERENCES records(id) ON DELETE CASCADE,
                    FOREIGN KEY (target_rec_id) REFERENCES records(id) ON DELETE CASCADE
                )
                """.trimIndent(),
                0
            )
            driver.executeUpdate(
                null,
                "CREATE UNIQUE INDEX IF NOT EXISTS idx_relations_unique ON _relations(origin_rec_id, target_rec_id)",
                0
            )
            driver.executeUpdate(
                null,
                "CREATE INDEX IF NOT EXISTS idx_relations_origin ON _relations(origin_rec_id)",
                0
            )
            driver.executeUpdate(
                null,
                "CREATE INDEX IF NOT EXISTS idx_relations_target ON _relations(target_rec_id)",
                0
            )

            // 6. System Logs
            driver.executeUpdate(
                null,
                """
                CREATE TABLE IF NOT EXISTS _system_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    level TEXT NOT NULL,
                    target TEXT NOT NULL,
                    message TEXT NOT NULL,
                    timestamp TEXT NOT NULL
                )
                """.trimIndent(),
                0
            )

            // 7. Engine Op Log & Sync Outbox
            driver.executeUpdate(
                null,
                """
                CREATE TABLE IF NOT EXISTS op_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ts INTEGER NOT NULL,
                    op TEXT NOT NULL,
                    duration_ms INTEGER NOT NULL,
                    rowcount INTEGER,
                    error TEXT
                )
                """.trimIndent(),
                0
            )

            driver.executeUpdate(
                null,
                """
                CREATE TABLE IF NOT EXISTS pending_sync (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    client_uuid TEXT UNIQUE NOT NULL,
                    op TEXT NOT NULL,
                    payload TEXT NOT NULL,
                    created_at INTEGER NOT NULL,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    last_error TEXT
                )
                """.trimIndent(),
                0
            )

            // 8. DivKit SDUI Schema Version Cache
            driver.executeUpdate(
                null,
                """
                CREATE TABLE IF NOT EXISTS sdui_schema_versions (
                    version_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    schema_version TEXT NOT NULL,
                    jti TEXT NOT NULL,
                    signed_envelope TEXT NOT NULL,
                    verified_payload TEXT NOT NULL,
                    received_at INTEGER NOT NULL,
                    is_active INTEGER NOT NULL DEFAULT 1,
                    summary TEXT NOT NULL
                )
                """.trimIndent(),
                0
            )
        }

        override fun migrate(driver: SqlDriver, oldVersion: Long, newVersion: Long) {
            if (oldVersion >= version) return

            // Create any missing tables first; existing tables are left untouched so the
            // rebuild steps below can convert their contents.
            create(driver)

            // 1. records.id: INTEGER -> TEXT (globally-unique text identity).
            val recordsIdType = columnType(driver, "records", "id")
            if (recordsIdType != null && recordsIdType.uppercase().contains("INT")) {
                driver.executeUpdate(null, "ALTER TABLE records RENAME TO _records_legacy", 0)
                driver.executeUpdate(
                    null,
                    """
                    CREATE TABLE records (
                        id TEXT PRIMARY KEY,
                        collection_id INTEGER NOT NULL,
                        data TEXT NOT NULL,
                        created TEXT NOT NULL,
                        updated TEXT NOT NULL,
                        FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE
                    )
                    """.trimIndent(),
                    0
                )
                driver.executeUpdate(
                    null,
                    "INSERT INTO records (id, collection_id, data, created, updated) " +
                        "SELECT CAST(id AS TEXT), collection_id, data, created, updated FROM _records_legacy",
                    0
                )
                driver.executeUpdate(null, "DROP TABLE _records_legacy", 0)
                // The legacy index moved with the renamed table, so create it after the drop.
                driver.executeUpdate(
                    null,
                    "CREATE INDEX IF NOT EXISTS idx_records_collection ON records(collection_id, id DESC)",
                    0
                )
            }

            // 2. _relations: drop origin_col_id/target_col_id/rel_name; TEXT endpoints + FK.
            if (hasColumn(driver, "_relations", "rel_name") || hasColumn(driver, "_relations", "origin_col_id")) {
                driver.executeUpdate(null, "ALTER TABLE _relations RENAME TO _relations_legacy", 0)
                driver.executeUpdate(
                    null,
                    """
                    CREATE TABLE _relations (
                        id            INTEGER PRIMARY KEY AUTOINCREMENT,
                        origin_rec_id TEXT NOT NULL,
                        target_rec_id TEXT NOT NULL,
                        properties    TEXT,
                        FOREIGN KEY (origin_rec_id) REFERENCES records(id) ON DELETE CASCADE,
                        FOREIGN KEY (target_rec_id) REFERENCES records(id) ON DELETE CASCADE
                    )
                    """.trimIndent(),
                    0
                )
                driver.executeUpdate(
                    null,
                    """
                    INSERT INTO _relations (origin_rec_id, target_rec_id, properties)
                    SELECT CAST(origin_rec_id AS TEXT), CAST(target_rec_id AS TEXT), MAX(properties)
                    FROM _relations_legacy
                    GROUP BY CAST(origin_rec_id AS TEXT), CAST(target_rec_id AS TEXT)
                    """.trimIndent(),
                    0
                )
                driver.executeUpdate(null, "DROP TABLE _relations_legacy", 0)
                driver.executeUpdate(
                    null,
                    "CREATE UNIQUE INDEX IF NOT EXISTS idx_relations_unique ON _relations(origin_rec_id, target_rec_id)",
                    0
                )
                driver.executeUpdate(
                    null,
                    "CREATE INDEX IF NOT EXISTS idx_relations_origin ON _relations(origin_rec_id)",
                    0
                )
                driver.executeUpdate(
                    null,
                    "CREATE INDEX IF NOT EXISTS idx_relations_target ON _relations(target_rec_id)",
                    0
                )
            }

            // 3. Remove the application-maintained uniqueness table; SQLite expression
            //    indexes are now the single source of truth.
            driver.executeUpdate(null, "DROP TABLE IF EXISTS _unique_values", 0)

            // 4. Seed the fallback id sequence above the highest numeric-looking record id.
            val sequencePopulated = driver.executeQuery(
                null,
                "SELECT COUNT(*) FROM _record_id_sequence",
                0
            ).use { c -> if (c.next().value) (c.getLong(0) ?: 0L) > 0L else false }

            if (!sequencePopulated) {
                driver.executeUpdate(
                    null,
                    """
                    INSERT INTO _record_id_sequence (id)
                    SELECT COALESCE(MAX(CAST(id AS INTEGER)), 0)
                    FROM records
                    WHERE id GLOB '[0-9]*' AND id NOT GLOB '*[^0-9]*'
                    """.trimIndent(),
                    0
                )
            }

            // 5. Drop the tables the removed Signal capability created for itself. They were
            //    never part of the workspace schema, so a workspace could not see or export
            //    them; leaving them behind would keep dead key material on disk.
            listOf(
                "signal_identities",
                "signal_trusted_keys",
                "signal_prekeys",
                "signal_signed_prekeys",
                "signal_sessions",
                "signal_verifications"
            ).forEach { table ->
                driver.executeUpdate(null, "DROP TABLE IF EXISTS $table", 0)
            }

            // 6. Schema-generated indexes became partial (`WHERE collection_id = <id>`). The
            //    unscoped form indexed every collection's rows, so `idx_u_<inventory>_sku`
            //    rejected a second order that carried an item the first order already had.
            //    Drop them and clear the ledger; the next `ensureIndexes` recreates the scoped set.
            if (oldVersion < 6L) {
                val generated = mutableListOf<String>()
                driver.executeQuery(
                    null,
                    "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'records' " +
                        "AND (name LIKE 'idx_u_%' OR name LIKE 'idx_c_%' OR name LIKE 'idx_n_%')",
                    0
                ).use { c ->
                    while (c.next().value) c.getString(0)?.let { generated += it }
                }
                generated.forEach { name ->
                    driver.executeUpdate(null, "DROP INDEX IF EXISTS \"${name.replace("\"", "\"\"")}\"", 0)
                }
                driver.executeUpdate(null, "DELETE FROM _applied_indexes", 0)
            }
        }

        private fun columnType(driver: SqlDriver, table: String, column: String): String? {
            var type: String? = null
            driver.executeQuery(null, "PRAGMA table_info($table)", 0).use { c ->
                while (c.next().value) {
                    if ((c.getString(1) ?: "") == column) {
                        type = c.getString(2)
                        break
                    }
                }
            }
            return type
        }

        private fun hasColumn(driver: SqlDriver, table: String, column: String): Boolean =
            columnType(driver, table, column) != null
    }
}

class GenericDatabaseQueries(private val driver: SqlDriver) {

    fun insertOpLog(ts: Long, op: String, duration_ms: Long, rowcount: Long?, error: String?) {
        driver.executeUpdate(
            null,
            "INSERT INTO op_log (ts, op, duration_ms, rowcount, error) VALUES (?, ?, ?, ?, ?)",
            5
        ) {
            bindLong(0, ts)
            bindString(1, op)
            bindLong(2, duration_ms)
            if (rowcount != null) bindLong(3, rowcount) else bindNull(3)
            if (error != null) bindString(4, error) else bindNull(4)
        }
    }

    fun selectRecentOpLogs(limit: Int = 50): List<OpLogEntry> {
        val list = mutableListOf<OpLogEntry>()
        driver.executeQuery(
            null,
            "SELECT id, ts, op, duration_ms, rowcount, error FROM op_log ORDER BY id DESC LIMIT $limit",
            0
        ).use { c ->
            while (c.next().value) {
                list.add(
                    OpLogEntry(
                        id = c.getLong(0) ?: 0L,
                        ts = c.getLong(1) ?: 0L,
                        op = c.getString(2) ?: "",
                        durationMs = c.getLong(3) ?: 0L,
                        rowcount = try { c.getLong(4) } catch (_: Exception) { null },
                        error = c.getString(5)
                    )
                )
            }
        }
        return list
    }

    fun selectAllPendingSync(): List<PendingSyncEntry> {
        val list = mutableListOf<PendingSyncEntry>()
        driver.executeQuery(
            null,
            "SELECT id, client_uuid, op, payload, created_at, attempts, last_error FROM pending_sync ORDER BY id DESC LIMIT 100",
            0
        ).use { c ->
            while (c.next().value) {
                list.add(
                    PendingSyncEntry(
                        id = c.getLong(0) ?: 0L,
                        clientUuid = c.getString(1) ?: "",
                        op = c.getString(2) ?: "",
                        payload = c.getString(3) ?: "{}",
                        createdAt = c.getLong(4) ?: 0L,
                        attempts = c.getLong(5) ?: 0L,
                        lastError = c.getString(6)
                    )
                )
            }
        }
        return list
    }

    fun cacheAndActivateSchemaVersion(
        schemaVersion: String,
        jti: String,
        signedEnvelope: String,
        verifiedPayload: String,
        receivedAt: Long,
        summary: String
    ): Long {
        driver.executeUpdate(null, "UPDATE sdui_schema_versions SET is_active = 0", 0)
        driver.executeUpdate(
            null,
            """
            INSERT INTO sdui_schema_versions
            (schema_version, jti, signed_envelope, verified_payload, received_at, is_active, summary)
            VALUES (?, ?, ?, ?, ?, 1, ?)
            """.trimIndent(),
            6
        ) {
            bindString(0, schemaVersion)
            bindString(1, jti)
            bindString(2, signedEnvelope)
            bindString(3, verifiedPayload)
            bindLong(4, receivedAt)
            bindString(5, summary)
        }
        return driver.lastInsertedRowId()
    }

    fun selectActiveSchemaVersion(): CachedSchemaVersion? {
        var result: CachedSchemaVersion? = null
        driver.executeQuery(
            null,
            """
            SELECT version_id, schema_version, jti, signed_envelope, verified_payload, received_at, is_active, summary
            FROM sdui_schema_versions
            WHERE is_active = 1
            ORDER BY version_id DESC LIMIT 1
            """.trimIndent(),
            0
        ).use { c ->
            if (c.next().value) {
                result = CachedSchemaVersion(
                    versionId = c.getLong(0) ?: 0L,
                    schemaVersion = c.getString(1) ?: "1.0",
                    jti = c.getString(2) ?: "",
                    signedEnvelope = c.getString(3) ?: "",
                    verifiedPayload = c.getString(4) ?: "",
                    receivedAt = c.getLong(5) ?: 0L,
                    isActive = (c.getLong(6) ?: 0L) == 1L,
                    summary = c.getString(7) ?: ""
                )
            }
        }
        return result
    }

    fun selectAllSchemaVersions(): List<CachedSchemaVersion> {
        val list = mutableListOf<CachedSchemaVersion>()
        driver.executeQuery(
            null,
            """
            SELECT version_id, schema_version, jti, signed_envelope, verified_payload, received_at, is_active, summary
            FROM sdui_schema_versions
            ORDER BY version_id DESC
            """.trimIndent(),
            0
        ).use { c ->
            while (c.next().value) {
                list.add(
                    CachedSchemaVersion(
                        versionId = c.getLong(0) ?: 0L,
                        schemaVersion = c.getString(1) ?: "1.0",
                        jti = c.getString(2) ?: "",
                        signedEnvelope = c.getString(3) ?: "",
                        verifiedPayload = c.getString(4) ?: "",
                        receivedAt = c.getLong(5) ?: 0L,
                        isActive = (c.getLong(6) ?: 0L) == 1L,
                        summary = c.getString(7) ?: ""
                    )
                )
            }
        }
        return list
    }

    fun activateSchemaVersionById(versionId: Long) {
        driver.executeUpdate(null, "UPDATE sdui_schema_versions SET is_active = 0", 0)
        driver.executeUpdate(
            null,
            "UPDATE sdui_schema_versions SET is_active = 1 WHERE version_id = ?",
            1
        ) {
            bindLong(0, versionId)
        }
    }

    fun deletePendingSync(clientUuid: String) {
        driver.executeUpdate(
            null,
            "DELETE FROM pending_sync WHERE client_uuid = ?",
            1
        ) {
            bindString(0, clientUuid)
        }
    }

    fun incrementPendingAttempts(clientUuid: String) {
        driver.executeUpdate(
            null,
            "UPDATE pending_sync SET attempts = attempts + 1 WHERE client_uuid = ?",
            1
        ) {
            bindString(0, clientUuid)
        }
    }

    fun markPendingDead(reason: String, clientUuid: String) {
        driver.executeUpdate(
            null,
            "UPDATE pending_sync SET attempts = attempts + 1, last_error = ? WHERE client_uuid = ?",
            2
        ) {
            bindString(0, reason)
            bindString(1, clientUuid)
        }
    }
}
