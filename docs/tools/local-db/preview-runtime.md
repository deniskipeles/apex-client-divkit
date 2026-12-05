# Preview runtime — `executeV2Query`

The dev-server has no SQLite. It evaluates the **same document** over
`WorkspaceMemoryDb` rows, so a card that renders in the browser renders on the handset.

```ts
import { executeV2Query, isV2Query } from '@apex/pos-ui/android-runtime'

if (isV2Query(payload)) {
  const rows = executeV2Query(db, payload)   // db: has / schema / query
}
```

`apps/dev-server/client/src/workspace/localDb.ts` routes `local-db://op/db.query` and
`records.query` through it; a v2 payload never reaches the v1 query path.

## What it implements

Everything the compiler implements, evaluated row by row:

| Area | Function |
| :--- | :--- |
| named queries, `@ref`, `@values`, `@recursive` | `registerNamed`, `evalValues`, `evalRecursive` |
| set operations | `evalSetOp` |
| `expand` (one and many), `join` | `evalNode` |
| `groupBy` / `aggregate` / `having` | `evalAggregate` |
| `window` | `evalWindow`, `windowValue` |
| `select`, `@case`, `@cast`, `@query` | `evalSelect`, `evalExpr` |
| predicates and operators | `evalPredicate`, `evalFieldCondition`, `evalOperator` |

## Deliberate differences

| Area | Device | Preview |
| :--- | :--- | :--- |
| `@raw` | emits SQL | throws — there is no browser equivalent |
| `@values` | inline table | `evalValues` |
| JSON array column | `json_each` | `asList` parses the stored JSON text |
| `@literal` | binds the JSON value | returns the value as-is (a number stays a number) |
| recursion | SQLite `WITH RECURSIVE` | frontier loop, capped at 200 iterations |

Nothing is fabricated: an unsupported directive throws rather than returning a different
answer. A tool that only exists on the device reports `unavailable`; the query engine has no
such split — every directive in [apexquery-v2.md](apexquery-v2.md) runs in both runtimes.

## Rows and types

`WorkspaceMemoryDb` stores a row as `{id, created, updated, ...fields}` with values as the
engine would return them (arrays as JSON text, dates as ISO strings). `resolveRef` looks at
the row first, then the expanded aliases, so `customer.tier` resolves after
`expand('customer', …, {select: {tier: 'tier'}})`.

## Local vs server tool mode

The workspace toolbar's `LOCAL | SERVER` switch chooses where `tools://` actions run. Query
documents are data: `local-db://` runs in the browser in local mode, and in server mode the
same payload goes to `POST /api/tools/invoke`. The interpreter is the same module in both
cases, so the answer does not change with the mode.
