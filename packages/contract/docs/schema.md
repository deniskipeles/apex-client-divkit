# Workspace Database Schema (v6)

Per-workspace SQLite schema. Copied verbatim from `WorkspaceDatabase.Schema.create()` in
`apps/android/src/main/java/engine/db/WorkspaceDatabase.kt` (mirrored by
`apps/ios/Sources/Engine/DB/WorkspaceDatabase.swift`). Schema version: `5`.

```sql
CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    schema TEXT,
    index_key TEXT UNIQUE
);

CREATE TABLE IF NOT EXISTS records (
    id TEXT PRIMARY KEY,
    collection_id INTEGER NOT NULL,
    data TEXT NOT NULL,
    created TEXT NOT NULL,
    updated TEXT NOT NULL,
    FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_records_collection ON records(collection_id, id DESC);

-- Registry of schema-generated expression indexes.
CREATE TABLE IF NOT EXISTS _applied_indexes (
    index_name    TEXT PRIMARY KEY,
    collection_id INTEGER NOT NULL,
    kind          TEXT NOT NULL,
    fields        TEXT NOT NULL
);

-- Fallback TEXT id generator (AUTOINCREMENT needs an INTEGER key).
CREATE TABLE IF NOT EXISTS _record_id_sequence (
    id INTEGER PRIMARY KEY AUTOINCREMENT
);

-- Inter-record linkages. Endpoints are TEXT record ids with FK cascades.
CREATE TABLE IF NOT EXISTS _relations (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    origin_rec_id TEXT NOT NULL,
    target_rec_id TEXT NOT NULL,
    properties    TEXT,
    FOREIGN KEY (origin_rec_id) REFERENCES records(id) ON DELETE CASCADE,
    FOREIGN KEY (target_rec_id) REFERENCES records(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_relations_unique ON _relations(origin_rec_id, target_rec_id);
CREATE INDEX IF NOT EXISTS idx_relations_origin ON _relations(origin_rec_id);
CREATE INDEX IF NOT EXISTS idx_relations_target ON _relations(target_rec_id);

CREATE TABLE IF NOT EXISTS _system_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    level TEXT NOT NULL,
    target TEXT NOT NULL,
    message TEXT NOT NULL,
    timestamp TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS op_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    op TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    rowcount INTEGER,
    error TEXT
);

CREATE TABLE IF NOT EXISTS pending_sync (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_uuid TEXT UNIQUE NOT NULL,
    op TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT
);

CREATE TABLE IF NOT EXISTS sdui_schema_versions (
    version_id INTEGER PRIMARY KEY AUTOINCREMENT,
    schema_version TEXT NOT NULL,
    jti TEXT NOT NULL,
    signed_envelope TEXT NOT NULL,
    verified_payload TEXT NOT NULL,
    received_at INTEGER NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    summary TEXT NOT NULL
);
```

## Unique constraints and query indexes

Uniqueness and JSON query acceleration are enforced by SQLite expression indexes over
`records.data`, created from the collection schema rather than by a shadow table. For every
collection the engine derives:

- `idx_u_<collectionId>_<field>` — `UNIQUE` index for each field with `"unique": true`.
- `idx_c_<collectionId>_<n>` — `UNIQUE` index for each `composite_unique` field list.
- `idx_n_<collectionId>_<field>` — non-unique index for each field with `"sql_indexed": true`.

Each index is `(collection_id, json_extract(data, '$.<field>'))` and is **partial to its
collection**: `... WHERE collection_id = <collectionId>`. The predicate matters — without it the
index covers every row in `records`, so `idx_u_<inventory>_sku` would also reject two
`order_lines` rows that share a sku, and a second order could not hold a product the first one
already held. A duplicate insert inside the owning collection still makes SQLite raise a
constraint error, and the planner still satisfies `collection_id = ? AND
json_extract(data, '$.<field>') = ?` from the index because that equality implies the
predicate.

`_applied_indexes` records the indexes currently in force; `ensureIndexes` reconciles it with
the schema on import, creating missing indexes, dropping removed ones and recreating changed
ones. The ledger stores the field set but not the predicate, so the reconcile also reads each
index's live `sqlite_master.sql` and rebuilds it when the predicate is missing. Before creating
a unique index it scans for existing duplicates and fails with a clear validation error if any
are found.

## Record identity

`records.id` is `TEXT`, so a caller may supply its own identifier (e.g. `"customer_abc"`)
and numeric identifiers share the same representation (`"42"`). When no `id` is supplied the
engine draws the next value from `_record_id_sequence` and stores it as text.

## Relations

`_relations` links two records by their text ids. A row is materialised only when the
relation needs it:

- `cascade_on_target_delete` — deleting the target deletes the origin.
- `relation_type = many` — many-to-many edges.
- `has_properties` — the optional `<relation>_properties` object is stored in `properties`.
- `sql_indexed` — the relation is indexed for reverse lookups.

A plain single-reference relation is not materialised; its value lives in `records.data`
only. Foreign keys cascade on delete, so removing either endpoint removes the relation rows
that reference it.

## Migration (v3 → v4)

`WorkspaceDatabase.Schema.migrate` converts an existing v3 database in place:

1. `records.id` is rebuilt from `INTEGER` to `TEXT`, preserving row values via `CAST(id AS TEXT)`.
2. `_relations` is rebuilt to the four-column shape, collapsing legacy rows per
   `(origin_rec_id, target_rec_id)` and dropping `origin_col_id`, `target_col_id` and `rel_name`.
3. `_unique_values` is dropped; uniqueness is provided by the expression indexes.
4. `_record_id_sequence` is seeded above the highest numeric-looking record id.

## Migration (v4 → v5)

The Signal session capability was removed, so the six tables it created for itself are dropped:
`signal_identities`, `signal_trusted_keys`, `signal_prekeys`, `signal_signed_prekeys`,
`signal_sessions` and `signal_verifications`. None of them were ever part of the workspace
schema — a workspace could not read, query or export them — so the drop is safe on every
installation, and dropping them removes stale key material.

`tools://crypto` replaces the capability as stateless primitives (`digest`, `hmac`, `hkdf`,
`pbkdf2`, `encrypt`/`decrypt`, `sign`/`verify`, `derive_bits`, `generate_key`, `random`,
`random_uuid`) that keep no state, so a workspace that wants a session protocol stores it in its
own collection. See `docs/tools/crypto.md`.

## Migration (v5 → v6)

Schema-generated indexes became partial (`WHERE collection_id = <id>`). The unscoped form
indexed every collection's rows, so a unique field on one collection rejected a legal duplicate
in another — the reported case was `idx_u_1_sku` refusing a second order that carried an item
the first order already held.

`Schema.migrate` drops every `idx_u_*` / `idx_c_*` / `idx_n_*` index on `records` and clears
`_applied_indexes` when `oldVersion < 6`; the next `ensureIndexes` pass recreates the scoped set
from the collection schemas. No record data is touched, and a database that skipped the
migration still upgrades on the first reconcile because `ensureIndexes` compares the live
predicate, not just the ledger entry.
