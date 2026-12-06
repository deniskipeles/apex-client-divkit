# Testing

Five suites pin the engine. A change that breaks one of them is a change that would break a
card.

| Suite | Command | Pins |
| :--- | :--- | :--- |
| `ApexQueryV2Test` (Kotlin) | `./gradlew testDevDebugUnitTest --tests "com.example.ApexQueryV2Test"` | the compiler against a real SQLite database |
| `FilterNodeOperatorsTest` (Kotlin) | same task, `--tests "com.example.FilterNodeOperatorsTest"` | v1 filters, the array form, the v2 operators, SQL and in-memory parity |
| `tests/query/*.test.ts` (vitest) | `pnpm test:dev-server` | the preview interpreter, the builder's documents and their answers |
| `BundledSqliteTest` (Robolectric) | `./gradlew testDevDebugUnitTest --tests "com.example.BundledSqliteTest"` | the shipped SQLite has JSON1, the schema is created and versioned, transactions roll back and nest as savepoints |
| `WorkspaceReclaimTest` (Robolectric) | `./gradlew testDevDebugUnitTest --tests "com.example.WorkspaceReclaimTest"` | in-memory journal, legacy sidecar removal, rows still readable |

## `ApexQueryV2Test`

Runs the real compiler against the bundled SQLite (host natives under Robolectric), so it
exercises JSON1, casts, CTEs and the window frames — not a mock. It covers filters, expand
(one and many), `@case` / `@cast`, `@query`, `groupBy` / `aggregate` / `having`, `window`, set
operations, `@values`, `@recursive`, `$in` / `$nin` with `@ref`, parameters and the result
cache.

Adding a directive means adding a case here first: the test is the specification.

## `FilterNodeOperatorsTest`

Pins the operator contract at the AST level:

- the array form compiles to `AND`ed conditions,
- `$between` is parameterised and rejects a malformed operand,
- `$null` / `$notNull` emit `IS NULL` / `IS NOT NULL`,
- `$anyIn` / `$allIn` / `$noneIn` use `json_each`, and empty operands are decided at plan time,
- an unknown `$operator` throws instead of matching nothing,
- the in-memory `matches` path agrees with the SQL path.

## `tests/query`

- `filters.test.ts` — `parseWhere` and the operator table in `WorkspaceMemoryDb`.
- `v2.test.ts` — `executeV2Query` over a fixture database: every directive, plus the
  "unavailable rather than fabricated" rule.
- `builder.test.ts` — `@apex/query`: the emitted document for each builder call, and the
  same document executed through the interpreter (so a builder change that would not run on
  a device fails here).

## Type-level checks

`packages/query/tests/types.test.ts` holds `@ts-expect-error` assertions:
`o.status.eq('complet')`, `o.missing`, `o.total.eq('10')` and a non-grouped column after
`.group()` must all fail to compile. `pnpm typecheck` runs it for every workspace package.

## Adding a directive

1. Compile it in `V2Compiler.kt` and run it in `ApexQueryV2Test`.
2. Evaluate it in `v2Query.ts` and add a case to `tests/query/v2.test.ts`.
3. Add a builder method in `packages/query` and a document assertion in `builder.test.ts`.
4. Document it in [apexquery-v2.md](apexquery-v2.md) and, if it is an operator,
   [operators.md](operators.md).

Skipping step 2 is how the preview and the device drift apart; skipping step 3 is how a card
ends up hand-writing JSON that nothing checks.
