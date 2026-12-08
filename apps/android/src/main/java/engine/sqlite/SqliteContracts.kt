package engine.sqlite

import java.io.Closeable

sealed interface QueryResult<T> {
    val value: T

    @JvmInline
    value class Value<T>(override val value: T) : QueryResult<T>
}

interface SqlCursor : Closeable {
    fun next(): QueryResult<Boolean>
    val columnCount: Int
    fun getColumnName(index: Int): String
    fun getString(index: Int): String?
    fun getLong(index: Int): Long?
    fun getDouble(index: Int): Double?

    /**
     * The column's native SQLite value (`Long`, `Double`, `String`, `ByteArray` or `null`).
     * Callers that publish rows (the query engine) must not round-trip through [getString]:
     * a TEXT barcode is not a number, and a 20-digit one does not survive `toLong`/`toDouble`.
     */
    fun getValue(index: Int): Any? = getString(index)
}

interface SqlPreparedStatement {
    fun bindBytes(index: Int, bytes: ByteArray?)
    fun bindLong(index: Int, long: Long?)
    fun bindDouble(index: Int, double: Double?)
    fun bindString(index: Int, string: String?)
    fun bindBoolean(index: Int, boolean: Boolean?)
    fun bindNull(index: Int)
}

interface SqlDriver : Closeable {
    /**
     * False only if the loaded SQLite lacks the JSON1 extension. The workspace driver ships its
     * own library ([engine.sqlite.DirectSqliteDriver]), so this is a tripwire rather than a
     * property of the device's OS image.
     */
    val supportsJson1: Boolean get() = true

    fun executeQuery(
        identifier: Int?,
        sql: String,
        parameters: Int,
        binders: (SqlPreparedStatement.() -> Unit)? = null
    ): SqlCursor

    fun executeUpdate(
        identifier: Int?,
        sql: String,
        parameters: Int,
        binders: (SqlPreparedStatement.() -> Unit)? = null
    ): Long

    fun lastInsertedRowId(): Long

    /** Opens a transaction on the underlying connection. */
    fun beginTransaction()

    /** Marks the open transaction for commit; without this it rolls back on [endTransaction]. */
    fun setTransactionSuccessful()

    /** Commits or rolls back the open transaction. */
    fun endTransaction()
}

interface SqlSchema {
    val version: Long
    fun create(driver: SqlDriver)
    fun migrate(driver: SqlDriver, oldVersion: Long, newVersion: Long)
}
