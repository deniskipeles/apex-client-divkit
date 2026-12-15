package engine.db

import engine.db.query.QueryResultCache

import engine.sqlite.SqlDriver
import java.io.File

class WorkspaceManager(
    private val driverFactory: WorkspaceDriverFactory
) {
    private val idRegex = Regex("^[a-zA-Z0-9_-]{1,64}$")
    private val openDrivers = mutableMapOf<String, SqlDriver>()
    private val lock = kotlinx.coroutines.sync.Mutex()

    fun validateWorkspaceId(id: String) {
        require(idRegex.matches(id)) { "Invalid workspaceId: $id" }
    }

    suspend fun getDriver(workspaceId: String): SqlDriver {
        validateWorkspaceId(workspaceId)
        lock.lock()
        try {
            return openDrivers.getOrPut(workspaceId) {
                driverFactory.create(workspaceId)
            }
        } finally {
            lock.unlock()
        }
    }

    suspend fun <T> useDatabase(workspaceId: String, block: (WorkspaceDatabase) -> T): T {
        val driver = getDriver(workspaceId)
        return block(WorkspaceDatabase(driver))
    }

    suspend fun <T> useEngine(workspaceId: String, block: (ApexKitDatabaseEngine) -> T): T {
        val driver = getDriver(workspaceId)
        return block(ApexKitDatabaseEngine(driver))
    }

    suspend fun deleteWorkspace(workspaceId: String) {
        validateWorkspaceId(workspaceId)
        lock.lock()
        try {
            openDrivers.remove(workspaceId)?.close()
            platformDeleteWorkspaceFiles(workspaceId)
        } finally {
            lock.unlock()
        }
    }

    fun activeDatabaseFileNames(): List<String> = openDrivers.keys.map { "workspace_${it}.db" }

    /**
     * Writes a transactionally consistent copy of the workspace database to [destination].
     *
     * `VACUUM INTO` is a single SQLite statement, so it cannot observe a half-written row from
     * a background action. The destination is replaced if it already exists.
     */
    suspend fun vacuumInto(workspaceId: String, destination: File) {
        validateWorkspaceId(workspaceId)
        destination.parentFile?.mkdirs()
        if (destination.exists()) destination.delete()
        lock.lock()
        try {
            val driver = openDrivers.getOrPut(workspaceId) { driverFactory.create(workspaceId) }
            val escaped = destination.absolutePath.replace("'", "''")
            driver.executeUpdate(null, "VACUUM INTO '$escaped'", 0)
        } finally {
            lock.unlock()
        }
    }

    /**
     * Atomically replaces a workspace with a staged backup.
     *
     * The live driver is closed before any file moves. The previous database, sandbox, offline
     * cache and applied update are kept under `files/restore_bak/<id>/` until the new driver has
     * opened and [afterOpen] has completed, so a bad archive cannot leave the workspace empty.
     */
    suspend fun replaceFromBackup(
        workspaceId: String,
        database: File,
        sandbox: File?,
        offlineCache: File?,
        updateDir: File?,
        afterOpen: ((WorkspaceDatabase) -> Unit)? = null
    ) {
        validateWorkspaceId(workspaceId)
        val ctx = currentAndroidContext?.invoke() ?: error("Android context not initialised")
        val filesDir = ctx.filesDir
        val dbTarget = ctx.getDatabasePath("workspace_$workspaceId.db")
        val sandboxTarget = File(filesDir, "workspaces/$workspaceId")
        val cacheTarget = File(filesDir, "offline_cache/$workspaceId.json")
        val updateTarget = File(engine.workspace.WorkspaceUpdate.directory(filesDir), workspaceId)
        val rollbackRoot = File(filesDir, "restore_bak/$workspaceId")

        lock.lock()
        try {
            openDrivers.remove(workspaceId)?.close()
            QueryResultCache.invalidate(workspaceId)

            rollbackRoot.deleteRecursively()
            rollbackRoot.mkdirs()
            DATABASE_SUFFIXES.forEach { suffix ->
                val live = File(dbTarget.path + suffix)
                if (live.exists()) live.copyTo(File(rollbackRoot, "db/workspace.db$suffix").apply { parentFile?.mkdirs() }, overwrite = true)
            }
            if (sandboxTarget.exists()) {
                sandboxTarget.copyRecursively(File(rollbackRoot, "files"), overwrite = true)
                sandboxTarget.deleteRecursively()
            }
            if (cacheTarget.exists()) {
                cacheTarget.copyTo(File(rollbackRoot, "offline.json").apply { parentFile?.mkdirs() }, overwrite = true)
                cacheTarget.delete()
            }
            if (updateTarget.exists()) {
                updateTarget.copyRecursively(File(rollbackRoot, "update"), overwrite = true)
                updateTarget.deleteRecursively()
            }

            try {
                dbTarget.parentFile?.mkdirs()
                database.copyTo(dbTarget, overwrite = true)
                if (sandbox != null) sandbox.copyRecursively(sandboxTarget, overwrite = true) else sandboxTarget.mkdirs()
                if (offlineCache != null) offlineCache.copyTo(cacheTarget.apply { parentFile?.mkdirs() }, overwrite = true)
                if (updateDir != null) updateDir.copyRecursively(updateTarget, overwrite = true)

                val driver = driverFactory.create(workspaceId)
                openDrivers[workspaceId] = driver
                afterOpen?.invoke(WorkspaceDatabase(driver))
            } catch (failure: Throwable) {
                openDrivers.remove(workspaceId)?.close()
                DATABASE_SUFFIXES.forEach { suffix -> File(dbTarget.path + suffix).delete() }
                sandboxTarget.deleteRecursively()
                cacheTarget.delete()
                updateTarget.deleteRecursively()

                DATABASE_SUFFIXES.forEach { suffix ->
                    val saved = File(rollbackRoot, "db/workspace.db$suffix")
                    if (saved.exists()) saved.copyTo(File(dbTarget.path + suffix).apply { parentFile?.mkdirs() }, overwrite = true)
                }
                File(rollbackRoot, "files").takeIf { it.exists() }?.copyRecursively(sandboxTarget, overwrite = true)
                File(rollbackRoot, "offline.json").takeIf { it.exists() }?.copyTo(cacheTarget.apply { parentFile?.mkdirs() }, overwrite = true)
                File(rollbackRoot, "update").takeIf { it.exists() }?.copyRecursively(updateTarget, overwrite = true)
                throw failure
            }

            rollbackRoot.deleteRecursively()
        } finally {
            lock.unlock()
        }
    }

    private companion object {
        /** `""` is the main database; the rest are SQLite sidecars left by older builds. */
        val DATABASE_SUFFIXES = listOf("", "-wal", "-shm", "-journal")
    }

    /**
     * Drops the workspace's cached query results, deletes any legacy `-wal`/`-shm`/`-journal`
     * sidecar and vacuums the main file, returning the bytes that disappeared. Tenants journal
     * in memory, so a sidecar can only survive from an older build.
     */
    suspend fun reclaim(workspaceId: String): Long {
        validateWorkspaceId(workspaceId)
        QueryResultCache.invalidate(workspaceId)
        val path = driverPath(workspaceId)
        if (path.isEmpty()) return 0L
        getDriver(workspaceId)
        fun size(): Long = listOf("", "-wal", "-shm", "-journal").sumOf { File(path + it).length() }
        val before = size()
        listOf("-wal", "-shm", "-journal").forEach { File(path + it).delete() }
        runCatching { getDriver(workspaceId).executeUpdate(null, "VACUUM;", 0) }
        return (before - size()).coerceAtLeast(0L)
    }

    /**
     * Reclaims every open tenant database. The key set is snapshotted under [lock] and the
     * drivers are touched outside it: [getDriver] takes the same non-reentrant mutex, so
     * holding it here would deadlock.
     */
    suspend fun reclaimAll(): Long {
        lock.lock()
        val ids = try {
            openDrivers.keys.toList()
        } finally {
            lock.unlock()
        }
        var freed = 0L
        for (id in ids) {
            freed += runCatching { reclaim(id) }.getOrDefault(0L)
        }
        return freed
    }

    /** `databases/workspace_<id>.db` as the platform resolved it for this process. */
    private fun driverPath(workspaceId: String): String {
        val ctx = currentAndroidContext?.invoke() ?: return ""
        return ctx.getDatabasePath("workspace_$workspaceId.db").absolutePath
    }
}