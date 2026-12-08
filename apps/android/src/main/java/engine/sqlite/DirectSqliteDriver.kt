package engine.sqlite

import android.content.Context
import androidx.sqlite.SQLITE_DATA_BLOB
import androidx.sqlite.SQLITE_DATA_FLOAT
import androidx.sqlite.SQLITE_DATA_INTEGER
import androidx.sqlite.SQLITE_DATA_TEXT
import androidx.sqlite.SQLiteConnection
import androidx.sqlite.SQLiteStatement
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * The workspace database, on the SQLite that ships inside the APK.
 *
 * JSON1 (`json_extract`, `json_valid`) is a compile-time flag of the platform's library, and
 * Android below API 31 commonly ships without it — every ApexQuery v2 document would then fail
 * at runtime with "no such function". Bundling the library takes the device out of that
 * equation, so the SQL surface is identical on every handset the APK installs on.
 *
 * One connection serves the workspace, so every statement takes [lock]; a transaction holds it
 * for its whole duration, which is what the platform driver's exclusive transaction lock did.
 */
class DirectSqliteDriver(
    private val schema: SqlSchema,
    context: Context,
    name: String,
) : SqlDriver {

    private val library = BundledSQLiteDriver()
    private val file = context.getDatabasePath(name)
    private val lock = ReentrantLock()

    /** One entry per open transaction level: `true` once that level called [setTransactionSuccessful]. */
    private val transactions = ArrayDeque<Boolean>()

    private var connection: SQLiteConnection? = null
    private var lastRowId = 0L

    override val supportsJson1: Boolean by lazy {
        try {
            scalar("SELECT json_extract('{\"a\":1}', '$.a')") == 1L
        } catch (_: Throwable) {
            false
        }
    }

    // ------------------------------------------------------------------ statements

    override fun executeQuery(
        identifier: Int?,
        sql: String,
        parameters: Int,
        binders: (SqlPreparedStatement.() -> Unit)?
    ): SqlCursor = lock.withLock {
        connection().prepare(sql).use { statement ->
            binders?.let { StatementBinder(statement).it() }
            materialise(statement)
        }
    }

    override fun executeUpdate(
        identifier: Int?,
        sql: String,
        parameters: Int,
        binders: (SqlPreparedStatement.() -> Unit)?
    ): Long = lock.withLock {
        val conn = connection()
        conn.prepare(sql).use { statement ->
            binders?.let { StatementBinder(statement).it() }
            // A PRAGMA hands back a row (`journal_mode`); stepping once is what runs it.
            while (statement.step()) Unit
        }
        when (leadingKeyword(sql)) {
            "INSERT", "REPLACE" -> {
                lastRowId = scalar("SELECT last_insert_rowid()")
                scalar("SELECT changes()")
            }
            "UPDATE", "DELETE" -> scalar("SELECT changes()")
            else -> 0L
        }
    }

    override fun lastInsertedRowId(): Long = lastRowId

    private fun materialise(statement: SQLiteStatement): SqlCursor {
        val columns = statement.getColumnCount()
        val names = List(columns) { statement.getColumnName(it) }
        val rows = mutableListOf<List<Any?>>()
        while (statement.step()) rows.add(List(columns) { read(statement, it) })
        return RowCursor(names, rows)
    }

    private fun read(statement: SQLiteStatement, index: Int): Any? =
        when (statement.getColumnType(index)) {
            SQLITE_DATA_INTEGER -> statement.getLong(index)
            SQLITE_DATA_FLOAT -> statement.getDouble(index)
            SQLITE_DATA_TEXT -> statement.getText(index)
            SQLITE_DATA_BLOB -> statement.getBlob(index)
            else -> null
        }

    private fun scalar(sql: String): Long = connection().prepare(sql).use { statement ->
        if (statement.step()) statement.getLong(0) else 0L
    }

    // ------------------------------------------------------------------ transactions

    override fun beginTransaction() {
        connection()
        // The lock is held until endTransaction: another thread must not interleave a statement
        // into a transaction it does not own, which is what the platform driver guaranteed.
        lock.lock()
        try {
            val conn = connection()
            val depth = transactions.size
            if (depth == 0) {
                exec(conn, "BEGIN IMMEDIATE")
            } else {
                exec(conn, "SAVEPOINT ${savepoint(depth)}")
            }
            transactions.addLast(false)
        } catch (t: Throwable) {
            lock.unlock()
            throw t
        }
    }

    override fun setTransactionSuccessful() {
        lock.withLock {
            if (transactions.isNotEmpty()) transactions[transactions.lastIndex] = true
        }
    }

    override fun endTransaction() {
        try {
            lock.withLock {
                val successful = transactions.removeLastOrNull() ?: return
                val conn = connection ?: return
                if (transactions.isEmpty()) {
                    exec(conn, if (successful) "COMMIT" else "ROLLBACK")
                } else {
                    val savepoint = savepoint(transactions.size)
                    if (successful) {
                        exec(conn, "RELEASE $savepoint")
                    } else {
                        exec(conn, "ROLLBACK TO $savepoint")
                        exec(conn, "RELEASE $savepoint")
                    }
                }
            }
        } finally {
            if (lock.isHeldByCurrentThread) lock.unlock()
        }
    }

    private fun savepoint(depth: Int): String = "sp_$depth"

    // ------------------------------------------------------------------ lifecycle

    override fun close() {
        lock.withLock {
            connection?.close()
            connection = null
        }
    }

    private fun connection(): SQLiteConnection = lock.withLock {
        connection ?: open()
    }

    private fun open(): SQLiteConnection {
        file.parentFile?.mkdirs()
        val opened = library.open(file.absolutePath)
        // Assigned before the schema runs: its statements come back through this driver.
        connection = opened
        try {
            migrate(opened)
        } catch (t: Throwable) {
            connection = null
            opened.close()
            throw t
        }
        return opened
    }

    private fun migrate(conn: SQLiteConnection) {
        val version = pragma(conn, "user_version")
        when {
            version == 0L -> {
                schema.create(this)
                setUserVersion(conn, schema.version)
            }
            version < schema.version -> {
                schema.migrate(this, version, schema.version)
                setUserVersion(conn, schema.version)
            }
            version > schema.version -> throw IllegalStateException(
                "workspace database is version $version, newer than this build's ${schema.version}",
            )
        }
    }

    private fun pragma(conn: SQLiteConnection, name: String): Long =
        conn.prepare("PRAGMA $name").use { if (it.step()) it.getLong(0) else 0L }

    private fun setUserVersion(conn: SQLiteConnection, version: Long) {
        exec(conn, "PRAGMA user_version = $version")
    }

    private fun exec(conn: SQLiteConnection, sql: String) {
        conn.prepare(sql).use { while (it.step()) Unit }
    }
}

private fun leadingKeyword(sql: String): String =
    sql.trimStart().takeWhile { it.isLetter() }.uppercase()

/** [SqlPreparedStatement] indexes parameters from 0; SQLite binds them from 1. */
private class StatementBinder(private val statement: SQLiteStatement) : SqlPreparedStatement {
    override fun bindBytes(index: Int, bytes: ByteArray?) =
        if (bytes == null) statement.bindNull(index + 1) else statement.bindBlob(index + 1, bytes)

    override fun bindLong(index: Int, long: Long?) =
        if (long == null) statement.bindNull(index + 1) else statement.bindLong(index + 1, long)

    override fun bindDouble(index: Int, double: Double?) =
        if (double == null) statement.bindNull(index + 1) else statement.bindDouble(index + 1, double)

    override fun bindString(index: Int, string: String?) =
        if (string == null) statement.bindNull(index + 1) else statement.bindText(index + 1, string)

    override fun bindBoolean(index: Int, boolean: Boolean?) =
        if (boolean == null) statement.bindNull(index + 1)
        else statement.bindLong(index + 1, if (boolean) 1L else 0L)

    override fun bindNull(index: Int) = statement.bindNull(index + 1)
}

/**
 * Rows are read out of the statement eagerly: a cursor that outlived [DirectSqliteDriver.executeQuery]
 * would keep the single connection busy, and every consumer drains its rows inside `use { }`.
 */
private class RowCursor(
    private val names: List<String>,
    private val rows: List<List<Any?>>,
) : SqlCursor {

    private var rowIndex = -1

    override fun next(): QueryResult<Boolean> = QueryResult.Value(++rowIndex < rows.size)

    override val columnCount: Int get() = names.size

    override fun getColumnName(index: Int): String = names.getOrElse(index) { "" }

    private fun value(index: Int): Any? = rows.getOrNull(rowIndex)?.getOrNull(index)

    override fun getValue(index: Int): Any? = value(index)

    override fun getString(index: Int): String? = when (val value = value(index)) {
        null -> null
        is String -> value
        is ByteArray -> String(value, Charsets.UTF_8)
        else -> value.toString()
    }

    override fun getLong(index: Int): Long? = when (val value = value(index)) {
        null -> null
        is Long -> value
        else -> throw IllegalStateException("Column $index is not INTEGER")
    }

    override fun getDouble(index: Int): Double? = when (val value = value(index)) {
        null -> null
        is Double -> value
        else -> throw IllegalStateException("Column $index is not FLOAT")
    }

    override fun close() = Unit
}
