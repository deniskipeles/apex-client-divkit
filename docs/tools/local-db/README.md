# ApexQuery engine

The tenant data plane: one SQLite database per workspace, addressed through
`local-db://op/<name>` and the `db.*` / `records.*` operations. This directory is the engine
reference; [`../local-db.md`](../local-db.md) is the wire/URI reference and stays the entry
point for card authors.

| Document | Covers |
| :--- | :--- |
| [physical-model.md](physical-model.md) | `records` + `_relations`, what a collection is, ref/many, why the engine exists. |
| [apexquery-v2.md](apexquery-v2.md) | The v2 document: every directive, semantics, errors, detection. |
| [operators.md](operators.md) | Filter operators, expression functions, SQL and in-memory parity. |
| [compilation.md](compilation.md) | How a v2 document becomes one SQLite statement, fragment by fragment. |
| [schema.md](schema.md) | Collection schema: field types, relations, policies, lookup, references, seed. |
| [builder.md](builder.md) | `@apex/query` and `@apex/query/schema` — typed collections and queries in TypeScript. |
| [preview-runtime.md](preview-runtime.md) | `executeV2Query`: the browser interpreter the dev-server renders with. |
| [cache-and-storage.md](cache-and-storage.md) | `QueryResultCache`, the in-memory journal, reclaim and the storage report. |
| [cookbook.md](cookbook.md) | Recipes: top-N per group, running totals, membership, recursion, pagination. |
| [testing.md](testing.md) | The suites that pin all of the above and how to add a case. |

## The two versions

**v1** is the flat sibling object every existing card uses: `collection`, `select` (array),
`filter` / `where` (array of `{field, op, value}`), `sort` / `order_by`, `limit`, `offset`.
It compiles in `engine/db/query/QueryEngine.kt` and keeps working unchanged.

**v2** adds `params`, `queries`, `expand`, `groupBy` / `aggregate` / `having`, `window`, set
operations, `@recursive`, `@values`, `@ref`, `@query`, `@case`, `@cast`, `@now`, `@interval`
and one `$fn` expression grammar. It compiles in `engine/db/query/V2Compiler.kt` to a single
statement over `records`.

A document is v2 when it carries any v2 key, or when `select` / `collection` is an object
rather than a name/array. v1 is never migrated and never deprecated; both paths are live.

## Where the code lives

| Path | Role |
| :--- | :--- |
| `apps/android/src/main/java/engine/db/EngineRegistry.kt` | Op dispatch; picks v1 or v2, reads/writes the result cache. |
| `apps/android/src/main/java/engine/db/query/V2Compiler.kt` | v2 document → SQLite SQL + bound params. |
| `apps/android/src/main/java/engine/db/query/V2Executor.kt` | Runs the statement; refuses a library without JSON1. |
| `apps/android/src/main/java/engine/db/query/QueryResultCache.kt` | Per-workspace LRU over compiled SQL + params. |
| `apps/android/src/main/java/engine/db/query/FilterNode.kt` | v1 filter AST, array form and the v2 operators. |
| `packages/pos-ui/src/android-runtime/v2Query.ts` | Browser interpreter (preview parity). |
| `packages/query/` | `@apex/query` builder + `@apex/query/schema` collection builder. |

## Invariants

- One document, two runtimes. The Android engine compiles it; the preview interprets it.
  There is no third implementation of query semantics.
- The document is data. A card carries it; nothing type-checks a card's JSON, so the builder
  and the tests are the guard rails.
- The cache is keyed by the compiled SQL *and* its parameters, and every non-read op clears
  the workspace's entries. A read never sees a stale row.
- v2 needs SQLite JSON1, and the workspace driver ships its own SQLite
  (`androidx.sqlite:sqlite-bundled`), so the engine does not inherit the platform library's
  compile flags. A library without JSON1 is still refused rather than answered differently.
