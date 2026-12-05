package engine.db.query

import kotlinx.serialization.json.JsonArray

/**
 * In-memory result cache in front of the tenant SQLite database.
 *
 * The workspace journal is no longer WAL: every write is durable in the main database, so a
 * read is answered from here until the next write invalidates the workspace's entries.
 * Keys are the compiled SQL plus its bound parameters, so two cards that build the same query
 * share one entry.
 */
object QueryResultCache {
    private const val MAX_ENTRIES = 512

    private val entries = object : LinkedHashMap<String, JsonArray>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, JsonArray>?): Boolean =
            size > MAX_ENTRIES
    }
    private val lock = Any()
    private var hits = 0L
    private var misses = 0L

    fun key(workspaceId: String, sql: String, params: List<Any?>): String = buildString {
        append(workspaceId)
        append('\u0000')
        append(sql)
        for (param in params) {
            append('\u0000')
            append(param)
        }
    }

    fun get(key: String): JsonArray? = synchronized(lock) {
        val hit = entries[key]
        if (hit == null) misses++ else hits++
        hit
    }

    fun put(key: String, rows: JsonArray) = synchronized(lock) {
        entries[key] = rows
    }

    fun invalidate(workspaceId: String) = synchronized(lock) {
        val prefix = "$workspaceId\u0000"
        entries.keys.removeAll { it.startsWith(prefix) }
    }

    fun clear() = synchronized(lock) {
        entries.clear()
        hits = 0
        misses = 0
    }

    fun stats(): Stats = synchronized(lock) { Stats(hits, misses, entries.size) }

    data class Stats(val hits: Long, val misses: Long, val size: Int)
}
