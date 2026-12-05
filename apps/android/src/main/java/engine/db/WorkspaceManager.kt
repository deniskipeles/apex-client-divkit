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