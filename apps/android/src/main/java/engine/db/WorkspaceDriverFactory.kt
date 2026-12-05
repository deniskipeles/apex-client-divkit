package engine.db

import android.content.Context
import engine.sqlite.DirectSqliteDriver
import engine.sqlite.SqlDriver

class WorkspaceDriverFactory(private val context: Context) {
    fun create(workspaceId: String): SqlDriver {
        require(WORKSPACE_ID_REGEX.matches(workspaceId)) { "Invalid workspaceId: $workspaceId" }
        return DirectSqliteDriver(
            schema = WorkspaceDatabase.Schema,
            context = context,
            name = "workspace_${workspaceId}.db"
        ).apply {
            // PRAGMAs must run outside SQLDelight's schema-creation transaction.
            // The journal lives in memory: no `-wal`/`-shm` sidecar, so no sidecar can grow
            // unnoticed. Reads are served by QueryResultCache instead.
            executeUpdate(null, "PRAGMA journal_mode = MEMORY;", 0)
            executeUpdate(null, "PRAGMA temp_store = MEMORY;", 0)
            executeUpdate(null, "PRAGMA synchronous = NORMAL;", 0)
            executeUpdate(null, "PRAGMA foreign_keys = ON;", 0)
        }
    }

    companion object {
        private val WORKSPACE_ID_REGEX = Regex("^[a-zA-Z0-9_-]{1,64}$")
    }
}

suspend fun platformDeleteWorkspaceFiles(workspaceId: String) {
    val ctx = currentAndroidContext?.invoke()
        ?: error("Android context not initialised")
    ctx.deleteDatabase("workspace_${workspaceId}.db")
    val dir = java.io.File(ctx.filesDir, "workspaces/$workspaceId")
    dir.deleteRecursively()
}

// Set by the host Application/Activity before engine use.
var currentAndroidContext: (() -> Context?)? = null
