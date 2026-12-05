package engine.db.query

import engine.sqlite.SqlDriver
import kotlinx.serialization.json.JsonArray

/** Executes a compiled v2 statement. v2 emits `json_extract`, so it needs SQLite JSON1. */
object V2Executor {
    fun execute(driver: SqlDriver, sql: String, params: List<Any?>): JsonArray {
        if (!driver.supportsJson1) {
            throw UnsupportedOperationException(
                "ApexQuery v2 needs SQLite JSON1; this build reports it unavailable",
            )
        }
        return JsonArray(QueryEngine.executeSql(driver, sql, params))
    }
}
