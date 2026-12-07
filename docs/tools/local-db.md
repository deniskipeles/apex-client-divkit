# Local Database Bridge (`local-db://op/<name>`)

The **Local Database Bridge** is the SDUI write/read path to each tenant's isolated SQLite
workspace. DivKit actions target `local-db://op/<operation>` and the [`EngineRouter`](../../apps/android/src/main/java/engine/router/EngineRouter.kt)
executes the operation through the [`EngineRegistry`](../../apps/android/src/main/java/engine/db/EngineRegistry.kt),
then publishes the result into reactive `user.*` DivKit variables through `EngineStateBridge`.

This is a **URL scheme**, not a `tools://` tool: it is the first-class data plane that the
DivKit document uses for its own persistence, while `tools://` hosts device capabilities.
Both are dispatched by the same router.

---

## 1. URI Grammar

```
local-db://op/<operation>
```

| Part | Description |
| :--- | :--- |
| `local-db://` | Scheme handled by `EngineRouter` (never leaves the device). |
| `op/` | Fixed path prefix. |
| `<operation>` | A whitelisted registry operation (`db.insert`, `db.query`, `db.count`, …). |

The router strips `local-db://op/` and passes the remainder as the operation name. Unknown
operations throw `SecurityException("Unknown operation: …")`, surfaced as an action error.

---

## 2. Operations

Operations are resolved by the registry's `when (opName)` whitelist. Several operations have
`records.*` aliases.

| Operation | Alias | Result type | Required payload keys |
| :--- | :--- | :--- | :--- |
| `db.import_schema` | `schema.import` | `SchemaImported` | `schema` (object) or the payload itself is the schema |
| `db.list_collections` | `schema.collections` | `Rows` | — |
| `db.insert` | `records.create` | `RowId` | `collection` \| `table`, `data` \| `values` |
| `db.query` | `records.query` | `Rows` | `from` \| `collection` \| `table` |
| `db.query_one` | `records.get` | `Row` | `collection` \| `table` |
| `db.count` | `records.count` | `Count` | `collection` \| `table` |
| `db.delete` | `records.delete` | `Count` | `collection` \| `table`, `id` \| `record_id` |
| `db.append_child` | `records.append_child` | `ChildList` | `collection`, `parent_id`, `data` |
| `db.set_child_qty` | `records.set_child_qty` | `ChildList` | `collection`, `parent_id`, `id`, `quantity` |
| `db.remove_child` | `records.remove_child` | `ChildList` | `collection`, `parent_id`, `id` \| `data` |
| `kiosk.create` | `kiosk.new` | `Row` | `direction`, `terminal_id` |
| `kiosk.add_line` | `kiosk.add` | `Row` | `order_id`, `sku`, `item_name`, `unit_price`, `quantity` |
| `kiosk.set_qty` | — | `Row` | `order_id`, `line_id`, `quantity` |
| `kiosk.remove_line` | `kiosk.remove` | `Row` | `order_id`, `line_id` |
| `kiosk.submit` | — | `Row` | `order_id` |
| `kiosk.load` | — | `Row` | `order_id` or `direction` |
| `kiosk.list` | `kiosk.orders` | `Row` | `direction`?, `status`?, `limit`? |
| `kiosk.export` | — | `Row` | `order_id` |

### Operation details

- **`db.import_schema`** — imports a tenant schema JSON (collections + fields) and returns the
  number of collections created.
- **`db.list_collections`** — returns one row per collection: `{ id, name, index }`.
- **`db.insert`** — inserts a record from `data`/`values`. Accepts `auth_role` (default
  `public`) and `auth_uid` (default `0`) for claim-based writes. Set `enqueue_sync: true` to
  also append the mutation to the `pending_sync` outbox (with an optional `client_uuid`).
  Returns the new row id.
- **`db.query`** — runs an ApexQuery AST against a collection. Supports `select` (simple field
  names or `{ field, expr, fn, as }` objects), `where`/`filter`, `sort`/`order_by`, `limit`
  (default `100`), and `offset`.
- **`db.query_one`** — returns the first matching record (with its `id`) or an empty row.
- **`db.count`** — returns the number of records matching the `where` filter.
- **`db.remove_child`** — removes one child row and returns the parent's recomputed roll-ups
  (`item_count`, `total`, `total_display`, `lines_json`). It takes the child's row `id`; when the
  caller only knows the merge key (a catalogue row carries a `sku`, not the line id) pass `data`
  with the schema's `append.merge_key` field(s) and the matching child is removed. Either way a
  miss returns `failed` instead of deleting a different row.
- **`kiosk.list`** — lists orders newest-first for an optional `direction`
  (`CUSTOMER_REQUEST` / `OWNER_RECEIPT`) and `status` (`DRAFT` / `SUBMITTED`), up to `limit`
  (default 10, max 50). Returns `orders_json` (one object per order: `id`, `order_label`,
  `status`, `direction`, `item_count`, `total_display`, `created_at`), `order_count` and
  `orders_total_display`. The kiosk owner card uses it to list submitted customer orders.
- **`db.delete`** — deletes one record by its `id`. Record ids are `TEXT`, so both
  caller-supplied values (`"customer_abc"`) and generated numeric strings (`"42"`) work;
  returns `1` when a row was removed.

### Demo schemas

The built-in demo tenants load their collection definitions from
`apps/android/src/main/resources/demo/workspace/collections/*.json`; `index.json` is the
manifest. Adding a collection is a data change, not a Kotlin change. The APEX KIOSK card
seeds `user.catalog_json` from the `inventory` collection at workspace startup, so its
catalog `json_list` renders before the first `db.query` action.

### Filters

`where` is an array of `{ field | column, op, value }` objects (`op` defaults to `=`).
Example: `{"field": "status", "op": "=", "value": "OPEN"}`.

### ApexQuery v2

v1 stays as it is; v2 is opt-in per document and detected by any v2 directive (or by an
object-valued `select` / `collection`). The document compiles to one SQLite statement over
`records`; a relation field is the id (or id array) stored in `records.data[<relation>]`, so
`expand` joins on that value rather than a second table.

```json
{
  "collection": "orders",
  "filter": { "$and": [{ "status": "completed" }, { "total": { "$between": [1, 500] } }] },
  "expand": { "customer": { "required": true, "select": { "tier": "tier" } } },
  "select": {
    "id": "id",
    "tier": "customer.tier",
    "band": { "@case": { "cases": [{ "when": { "$lt": ["total", 50] }, "then": "small" }], "else": "large" } }
  },
  "orderBy": [{ "total": "desc" }],
  "limit": 50
}
```

The full reference lives in [`local-db/`](local-db/README.md):

| Document | Covers |
| :--- | :--- |
| [local-db/apexquery-v2.md](local-db/apexquery-v2.md) | every directive, the stage order, the errors |
| [local-db/operators.md](local-db/operators.md) | filter operators and expression functions |
| [local-db/compilation.md](local-db/compilation.md) | how each fragment becomes SQL |
| [local-db/schema.md](local-db/schema.md) | collection schema: fields, relations, policies |
| [local-db/builder.md](local-db/builder.md) | `@apex/query` — typed collections and queries |
| [local-db/preview-runtime.md](local-db/preview-runtime.md) | the browser interpreter |
| [local-db/cache-and-storage.md](local-db/cache-and-storage.md) | result cache, in-memory journal, reclaim |
| [local-db/cookbook.md](local-db/cookbook.md) | whole-document recipes |
| [local-db/testing.md](local-db/testing.md) | the suites that pin the engine |

Three rules worth repeating here:

- `window` cannot share a statement with `GROUP BY`; group first (a `@ref` stage) and window
  the result. A window over a raw collection is refused.
- `$nin` against `@ref` compiles to `NOT EXISTS`, never `NOT IN`.
- v2 needs SQLite JSON1; the workspace driver bundles its own SQLite, so the engine does not
  depend on the platform library's compile flags. A library without JSON1 still rejects v2
  rather than answering a different shape.

Results are cached per workspace, keyed by the compiled SQL and its parameters, and every
write drops the workspace's entries. The tenant journal is `PRAGMA journal_mode = MEMORY`, so
there are no `-wal`/`-shm` sidecars to checkpoint.

### Limits

- Payloads larger than **128 KB** are rejected with `SecurityException`.
- Each operation runs under a **5 s** timeout (`OP_TIMEOUT_MS`).
- Every call is logged to the `op_log` table with duration, rowcount, and error.

---

## 3. Output Mapping

Result values are written to `user.*` variables named by the action's `payload.output`
object. For `db.query`, a special `json_list_var` key publishes the whole result set as a JSON
string for a DivKit `json_list` block.

| Result type | Mapping |
| :--- | :--- |
| `Rows` | `output[column] → user.*` (array of column values); `"*"`/`"_json"` → JSON string of all rows; `json_list_var` → JSON string |
| `Row` | `output[column] → user.*` (scalar) |
| `RowId` | `output.id → user.*` (integer) |
| `Count` | `output.count → user.*` (integer) |
| `Scalar` | `output.value → user.*` |
| `SchemaImported` | `output.collections → user.*` (integer) |

Output variable names **must** match `^user\.[a-zA-Z][a-zA-Z0-9_.]{0,62}$` or the call fails.

Errors are written to `user.engine_error`, and to `payload.error_variable` when supplied.

---

## 4. DivKit Usage Examples

### Insert an order and refresh the ledger
```json
{
  "type": "button",
  "text": "Add Order",
  "actions": [
    {
      "url": "local-db://op/db.insert",
      "payload": {
        "table": "orders",
        "data": { "item_name": "Wagyu Smash Burger", "sku": "ACM-101", "price": 16.50, "qty": 1 },
        "enqueue_sync": true,
        "output": { "id": "user.last_order_id" }
      }
    },
    { "url": "local-db://op/db.query", "payload": { "from": "orders", "json_list_var": "user.orders_json" } },
    { "url": "local-db://op/db.count", "payload": { "table": "orders", "output": { "count": "user.order_count" } } }
  ]
}
```

### Filtered query with projection and sort
```json
{
  "url": "local-db://op/db.query",
  "payload": {
    "from": "orders",
    "select": ["item_name", "sku", "price"],
    "where": [{ "field": "status", "op": "=", "value": "OPEN" }],
    "sort": "price DESC",
    "limit": 25,
    "output": { "item_name": "user.open_items" }
  }
}
```

### Delete a row by id
```json
{
  "url": "local-db://op/db.delete",
  "payload": {
    "table": "orders",
    "id": "@{item.id}",
    "output": { "count": "user.last_deleted_count" }
  }
}
```

---

## 5. Related

- The router also handles `hardware://<capability>` (capability-gated host actions),
  `tools://<toolId>/<operation>` (native tools), and `workspace://clear_all` (workspace reset).
- Tenant schemas and seed data are provisioned in
  [`WorkspaceProvisioner`](../../apps/android/src/main/java/com/example/enginehost/WorkspaceProvisioner.kt).
- The `local-db://` examples above are exercised live by the built-in demo tenant's catalog
  grid and order ledger.
- The engine reference (physical model, v2 document, compiler, schema, TypeScript builder,
  preview runtime, cache, cookbook) is [`local-db/`](local-db/README.md).
