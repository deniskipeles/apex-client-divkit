# Cache, journal and reclaim

A tenant database used to journal in WAL, which left `-wal`/`-shm` sidecars that could grow
unnoticed between checkpoints. The engine now journals **in memory** and caches reads.

## Journal

`WorkspaceDriverFactory` sets, on every tenant connection:

```sql
PRAGMA journal_mode = MEMORY;   -- no -wal / -shm files at all
PRAGMA temp_store   = MEMORY;   -- no temp files for sorts and GROUP BY
PRAGMA synchronous  = NORMAL;
PRAGMA foreign_keys = ON;
```

With `journal_mode = MEMORY` there is nothing to checkpoint and nothing to truncate: every
write is durable in the main database file, and the storage report cannot drift behind a
sidecar. A `-wal`/`-shm`/`-journal` file can still exist from an older build; the Files tab
counts it and **Reclaim storage** deletes it.

## SQLite library

The tenant database runs on the SQLite the APK ships (`androidx.sqlite:sqlite-bundled`), not on
the platform's copy. JSON1 (`json_extract`, `json_valid`) is a compile-time flag of the platform
library and Android below API 31 commonly omits it, which would make every v2 document fail with
`no such function`. `engine/sqlite/DirectSqliteDriver.kt` opens the bundled library at the same
`databases/workspace_<id>.db` path, so an existing tenant file keeps its data and its
`PRAGMA user_version`.

One connection serves a workspace, and a transaction holds the driver lock for its whole
duration (nested `beginTransaction` levels become savepoints), which is what the platform
driver's exclusive transaction lock provided. `supportsJson1` stays as a tripwire: v2 refuses to
run on a library without JSON1 instead of answering a different shape.

Unit tests run on the host JVM, so `build.gradle.kts` substitutes `sqlite-bundled-jvm` on the
unit-test runtime classpath — same Kotlin API, host natives.

## Query result cache

`engine/db/query/QueryResultCache.kt` is an LRU (512 entries) in front of SQLite:

- **Key**: workspace id + the compiled SQL + every bound parameter. Two cards that build the
  same statement share one entry.
- **Value**: the raw row array (`JsonArray`), so the v1 child projection still runs against
  the live schema on each read.
- **Invalidation**: `EngineRegistry` clears the workspace's entries for **every op that is not
  a read**. The read allowlist is `db.query`, `records.query`, `db.query_one`, `records.get`,
  `db.count`, `records.count`, `db.list_collections`, `schema.collections`. Inserts, updates,
  deletes, child ops, commits, imports, uploads — all drop the entries.
- **Clear**: `WorkspaceManager.reclaim` also drops the workspace's entries, and
  `QueryResultCache.clear()` empties everything (tests use it).

A read never sees a stale row, and the cache cannot serve another workspace's data: the
workspace id is part of the key and of the invalidation prefix.

`QueryResultCache.stats()` reports hits, misses and size for diagnostics.

## Reclaim

`WorkspaceManager.reclaim(workspaceId)`:

1. drops the workspace's cached reads,
2. deletes any legacy `-wal` / `-shm` / `-journal` sidecar,
3. runs `VACUUM` on the main file,
4. returns the bytes that disappeared.

`reclaimAll()` does that for every open tenant. The Files tab's **Reclaim storage** action
(`file_manager_reclaim_storage`) clears the app cache and calls `reclaimAll`, then reports
`Reclaimed X (cache Y • db Z)`.

`VACUUM` rewrites the database, so it is a user action, not something that runs on every
launch.

## Storage report

`AppStorageReportBuilder` partitions `dataDir` and the installed package into non-overlapping
buckets, so `total == package + data` and no byte is counted twice. `WorkspaceFileManager`
lists `-wal`/`-shm`/`-journal` alongside `workspace_<id>.db` only so an old build's leftovers
are still visible; a workspace whose folder is gone is still listed as
`<id> (database only)`.
