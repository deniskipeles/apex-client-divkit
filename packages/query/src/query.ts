/**
 * `@apex/query` — the query builder.
 *
 * Builds the ApexQuery v2 sibling document (`collection → filter → expand → select → groupBy
 * → aggregate → having → window → orderBy → limit → offset → distinct`). The document is the
 * wire format: the Android engine compiles it to SQLite (`engine/db/query/V2Compiler.kt`) and
 * the browser preview evaluates it (`@apex/pos-ui/android-runtime`). The builder emits no SQL
 * of its own — one document, two runtimes, no third implementation to keep in sync.
 */

import type { AnyCollection, FieldMap, Row } from './schema.ts'

export type Json = Record<string, unknown>
export type OrderDirection = 'asc' | 'desc'

const unwrap = (value: unknown): unknown => {
  if (value instanceof Expr) return value.toJSON()
  if (value instanceof FieldRef) return value.name
  if (Array.isArray(value)) return value.map(unwrap)
  return value
}

/** A boolean expression: `$and` / `$or` over field conditions. */
export class Predicate {
  readonly node: Json

  constructor(node: Json) {
    this.node = node
  }

  and(other: Predicate): Predicate {
    return new Predicate({ $and: [...this.siblings('$and', other)] })
  }

  or(other: Predicate): Predicate {
    return new Predicate({ $or: [...this.siblings('$or', other)] })
  }

  /** A chain of the same operator reads as one flat list, not a left-leaning tree. */
  private siblings(key: '$and' | '$or', other: Predicate): Json[] {
    const own = (this.node as Record<string, unknown>)[key]
    const theirs = (other.node as Record<string, unknown>)[key]
    return [
      ...(Array.isArray(own) ? (own as Json[]) : [this.node]),
      ...(Array.isArray(theirs) ? (theirs as Json[]) : [other.node]),
    ]
  }

  not(): Predicate {
    return new Predicate({ $not: this.node })
  }

  toJSON(): Json {
    return this.node
  }
}

/** A value expression: `$op`, `@fn`, `@case`, `@cast`, `@query`, a column name or a literal. */
export class Expr {
  readonly node: unknown

  constructor(node: unknown) {
    this.node = node
  }

  toJSON(): unknown {
    return this.node
  }
}

export class OrderTerm {
  readonly field: string
  readonly direction: OrderDirection

  constructor(field: string, direction: OrderDirection) {
    this.field = field
    this.direction = direction
  }

  toJSON(): Json {
    return { [this.field]: this.direction }
  }
}

/** A typed column handle: comparisons return predicates, `asc`/`desc` return order terms. */
export class FieldRef<T = unknown> {
  declare readonly __value?: T

  readonly name: string

  constructor(name: string) {
    this.name = name
  }

  private compare(op: string, value: unknown): Predicate {
    return new Predicate({ [this.name]: { [op]: unwrap(value) } })
  }

  eq(value: T): Predicate {
    return this.compare('$eq', value)
  }

  ne(value: T): Predicate {
    return this.compare('$ne', value)
  }

  gt(value: T): Predicate {
    return this.compare('$gt', value)
  }

  gte(value: T): Predicate {
    return this.compare('$gte', value)
  }

  lt(value: T): Predicate {
    return this.compare('$lt', value)
  }

  lte(value: T): Predicate {
    return this.compare('$lte', value)
  }

  in(values: readonly T[] | Expr): Predicate {
    return this.compare('$in', values)
  }

  nin(values: readonly T[] | Expr): Predicate {
    return this.compare('$nin', values)
  }

  between(low: T, high: T): Predicate {
    return new Predicate({ [this.name]: { $between: [unwrap(low), unwrap(high)] } })
  }

  isNull(): Predicate {
    return new Predicate({ [this.name]: { $null: true } })
  }

  isNotNull(): Predicate {
    return new Predicate({ [this.name]: { $null: false } })
  }

  /** Array column containment (`json_each` on the device). */
  anyIn(values: readonly string[]): Predicate {
    return this.compare('$anyIn', values)
  }

  allIn(values: readonly string[]): Predicate {
    return this.compare('$allIn', values)
  }

  noneIn(values: readonly string[]): Predicate {
    return this.compare('$noneIn', values)
  }

  like(pattern: string): Predicate {
    return this.compare('$like', pattern)
  }

  contains(value: string): Predicate {
    return this.compare('$contains', value)
  }

  asc(): OrderTerm {
    return new OrderTerm(this.name, 'asc')
  }

  desc(): OrderTerm {
    return new OrderTerm(this.name, 'desc')
  }

  toJSON(): string {
    return this.name
  }
}

export type Accessor<R> = { [K in keyof R]-?: FieldRef<R[K]> }

const makeAccessor = (names: string[]): Accessor<any> => {
  const accessor: Record<string, FieldRef> = {}
  for (const name of names) accessor[name] = new FieldRef(name)
  return accessor as Accessor<any>
}

/** Every collection row carries the engine's own columns alongside the declared fields. */
const collectionColumns = (fields: FieldMap): string[] => [
  ...Object.keys(fields),
  'id',
  'created',
  'updated',
]

// ---------------------------------------------------------------- aggregates

/** An aggregate to resolve inside `.group({ aggregate })`. */
export class AggPick {
  readonly op: string
  readonly pick?: (accessor: any) => FieldRef | Expr | string

  constructor(op: string, pick?: (accessor: any) => FieldRef | Expr | string) {
    this.op = op
    this.pick = pick
  }
}

const aggregateField = (pick: ((accessor: any) => FieldRef | Expr | string) | undefined, accessor: Accessor<any>): unknown => {
  if (!pick) return '*'
  const picked = pick(accessor)
  if (picked instanceof FieldRef) return picked.name
  if (picked instanceof Expr) return picked.toJSON()
  return picked
}

/** `agg.sum(o => o.total)` → `{ "$sum": "total" }` once the group is built. */
export const agg = {
  sum: (pick: (accessor: any) => FieldRef | Expr | string) => new AggPick('$sum', pick),
  avg: (pick: (accessor: any) => FieldRef | Expr | string) => new AggPick('$avg', pick),
  min: (pick: (accessor: any) => FieldRef | Expr | string) => new AggPick('$min', pick),
  max: (pick: (accessor: any) => FieldRef | Expr | string) => new AggPick('$max', pick),
  count: (pick?: (accessor: any) => FieldRef | Expr | string) => new AggPick('$count', pick),
  countDistinct: (pick: (accessor: any) => FieldRef | Expr | string) =>
    new AggPick('$countDistinct', pick),
}

type GroupKeyValue<K> = K extends (accessor: any) => FieldRef<infer T>
  ? T
  : K extends (accessor: any) => Expr
    ? unknown
    : never

type AggregateValue = number | null

export type GroupRow<By, Agg> = { [K in keyof By]: GroupKeyValue<By[K]> } & {
  [K in keyof Agg]: AggregateValue
}

// ---------------------------------------------------------------- expressions

export const lit = (value: unknown): Expr => new Expr({ '@literal': value })
export const param = (name: string): Expr => new Expr({ '@param': name })
export const now = (): Expr => new Expr({ '@now': true })
export const col = (name: string): Expr => new Expr(name)
export const ref = (name: string): Expr => new Expr({ '@ref': name })
export const fn = (name: string, ...args: unknown[]): Expr =>
  new Expr({ $fn: { name, args: args.map(unwrap) } })
export const sum = (value: unknown): Expr => new Expr({ $sum: unwrap(value) })
export const avg = (value: unknown): Expr => new Expr({ $avg: unwrap(value) })
export const min = (value: unknown): Expr => new Expr({ $min: unwrap(value) })
export const max = (value: unknown): Expr => new Expr({ $max: unwrap(value) })
export const count = (value: unknown = '*'): Expr => new Expr({ $count: unwrap(value) })
export const countDistinct = (value: unknown): Expr => new Expr({ $countDistinct: unwrap(value) })
export const dateTrunc = (unit: string, value: unknown): Expr =>
  new Expr({ $date_trunc: [unit, unwrap(value)] })
export const round = (value: unknown, digits = 0): Expr => new Expr({ $round: [unwrap(value), digits] })
export const add = (...values: unknown[]): Expr => new Expr({ $add: values.map(unwrap) })
export const sub = (left: unknown, right: unknown): Expr => new Expr({ $sub: [unwrap(left), unwrap(right)] })
export const mul = (...values: unknown[]): Expr => new Expr({ $mul: values.map(unwrap) })
export const div = (left: unknown, right: unknown): Expr => new Expr({ $div: [unwrap(left), unwrap(right)] })
export const cast = (to: 'INTEGER' | 'REAL' | 'TEXT', value: unknown): Expr =>
  new Expr({ '@cast': { to, value: unwrap(value) } })
/** `@interval` anchored on `@now` by default; `amount` is negative for the past. */
export const interval = (
  unit: 'second' | 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year',
  amount: number,
  anchor?: Expr,
): Expr => new Expr({ '@interval': { unit, amount, anchor: unwrap(anchor ?? now()) } })
export const ago = (unit: Parameters<typeof interval>[0], amount: number): Expr =>
  interval(unit, -Math.abs(amount))
/** Raw SQL. Audited: only legal with a `// @raw-justification: …` comment. */
export const raw = (sql: string): Expr => new Expr({ '@raw': { sql } })
export const scalarQuery = (builder: QueryBuilder<any> | Json): Expr =>
  new Expr({ '@query': builder instanceof QueryBuilder ? builder.toJSON() : builder })

export class CaseBuilder {
  private readonly cases: Array<{ when: Predicate; then: unknown }>

  constructor(cases: Array<{ when: Predicate; then: unknown }> = []) {
    this.cases = cases
  }

  when(predicate: Predicate, then: unknown): CaseBuilder {
    return new CaseBuilder([...this.cases, { when: predicate, then }])
  }

  otherwise(value: unknown): Expr {
    return new Expr({
      '@case': {
        cases: this.cases.map((entry) => ({ when: entry.when.toJSON(), then: unwrap(entry.then) })),
        else: unwrap(value),
      },
    })
  }
}

export const case_ = (): CaseBuilder => new CaseBuilder()

// ---------------------------------------------------------------- window

export class WindowSpec {
  private readonly order: Json[] = []
  private partitions: string[] = []
  private frame?: { preceding: number; following: number }
  private offsetValue?: number
  readonly fn: string
  readonly field?: string

  constructor(fn: string, field?: string) {
    this.fn = fn
    this.field = field
  }

  partitionBy(...fields: string[]): this {
    this.partitions = fields
    return this
  }

  orderBy(...terms: Array<OrderTerm | Json>): this {
    for (const term of terms) this.order.push(term instanceof OrderTerm ? term.toJSON() : term)
    return this
  }

  /** `ROWS BETWEEN <preceding> PRECEDING AND <following> FOLLOWING` (0 = current row). */
  rows(preceding: number, following = 0): this {
    this.frame = { preceding, following }
    return this
  }

  /** `lag` / `lead` distance. */
  offset(value: number): this {
    this.offsetValue = value
    return this
  }

  toJSON(): Json {
    return {
      fn: this.fn,
      ...(this.field ? { field: this.field } : {}),
      ...(this.partitions.length ? { partitionBy: this.partitions } : {}),
      ...(this.order.length ? { orderBy: this.order } : {}),
      ...(this.frame ? { frame: this.frame } : {}),
      ...(this.offsetValue !== undefined ? { offset: this.offsetValue } : {}),
    }
  }
}

export class WindowBuilder {
  sum(field: string): WindowSpec {
    return new WindowSpec('sum', field)
  }

  avg(field: string): WindowSpec {
    return new WindowSpec('avg', field)
  }

  min(field: string): WindowSpec {
    return new WindowSpec('min', field)
  }

  max(field: string): WindowSpec {
    return new WindowSpec('max', field)
  }

  count(field?: string): WindowSpec {
    return new WindowSpec('count', field)
  }

  lag(field: string): WindowSpec {
    return new WindowSpec('lag', field)
  }

  lead(field: string): WindowSpec {
    return new WindowSpec('lead', field)
  }

  rowNumber(): WindowSpec {
    return new WindowSpec('row_number')
  }

  rank(): WindowSpec {
    return new WindowSpec('rank')
  }

  denseRank(): WindowSpec {
    return new WindowSpec('dense_rank')
  }
}

// ---------------------------------------------------------------- serialisation

const STAGE_ORDER = [
  'params',
  'queries',
  'collection',
  'filter',
  'expand',
  'select',
  'groupBy',
  'aggregate',
  'having',
  'window',
  'orderBy',
  'limit',
  'offset',
  'distinct',
] as const

/** Canonical sibling order: two builders that mean the same thing serialise identically. */
export const serialise = (doc: Json): Json => {
  const out: Json = {}
  for (const key of STAGE_ORDER) {
    const value = doc[key]
    if (value === undefined || value === null) continue
    if (Array.isArray(value) && value.length === 0) continue
    if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) continue
    out[key] = value
  }
  for (const [key, value] of Object.entries(doc)) {
    if (!(key in out) && value !== undefined) out[key] = value
  }
  return out
}

const describe = (doc: Json): string => {
  const lines: string[] = []
  const from = doc.collection
  lines.push(
    typeof from === 'string'
      ? `collection ${from}`
      : `collection ${JSON.stringify(from)}`,
  )
  if (doc.filter) lines.push(`filter ${JSON.stringify(doc.filter)}`)
  if (doc.expand) lines.push(`expand ${Object.keys(doc.expand as Json).join(', ')}`)
  if (doc.select) lines.push(`select ${Object.keys(doc.select as Json).join(', ')}`)
  if (doc.groupBy) lines.push(`groupBy ${JSON.stringify(doc.groupBy)}`)
  if (doc.aggregate) lines.push(`aggregate ${Object.keys(doc.aggregate as Json).join(', ')}`)
  if (doc.having) lines.push('having')
  if (doc.window) lines.push(`window ${Object.keys(doc.window as Json).join(', ')}`)
  if (doc.orderBy) lines.push(`orderBy ${JSON.stringify(doc.orderBy)}`)
  if (doc.limit !== undefined) lines.push(`limit ${String(doc.limit)}`)
  if (doc.offset !== undefined) lines.push(`offset ${String(doc.offset)}`)
  if (doc.distinct) lines.push('distinct')
  return lines.join('\n')
}

// ---------------------------------------------------------------- builders

const orderTermJson = (term: OrderTerm | Json): Json =>
  term instanceof OrderTerm ? term.toJSON() : term

export class QueryBuilder<R> {
  protected readonly doc: Json
  protected readonly accessor: Accessor<R>

  constructor(collection: AnyCollection | Json, accessor?: Accessor<R>) {
    this.doc = collection instanceof Object && 'name' in collection
      ? { collection: (collection as AnyCollection).name }
      : { ...(collection as Json) }
    this.accessor = (accessor ??
      makeAccessor(collectionColumns((collection as AnyCollection).fields))) as Accessor<R>
  }

  /** Named values for `param(...)`; the engine binds them as SQL parameters. */
  params(values: Json): this {
    this.doc.params = { ...(this.doc.params as Json | undefined), ...values }
    return this
  }

  /** Register a named CTE (`@ref` / `$in: ref(...)` resolve against it). */
  with(name: string, sub: QueryBuilder<any> | Json): this {
    const queries = (this.doc.queries as Json | undefined) ?? {}
    queries[name] = sub instanceof QueryBuilder ? sub.toJSON() : sub
    this.doc.queries = queries
    return this
  }

  filter(fn: (accessor: Accessor<R>) => Predicate | Predicate[]): this {
    const produced = fn(this.accessor)
    const nodes = (Array.isArray(produced) ? produced : [produced]).map((entry) =>
      entry instanceof Predicate ? entry.toJSON() : (entry as unknown as Json),
    )
    const existing = this.doc.filter as Json | undefined
    const combined = nodes.length === 1 ? nodes[0] : { $and: nodes }
    if (!existing) {
      this.doc.filter = combined
      return this
    }
    const flat = (node: Json): Json[] => {
      const conjuncts = (node as Record<string, unknown>).$and
      return Array.isArray(conjuncts) ? (conjuncts as Json[]) : [node]
    }
    this.doc.filter = { $and: [...flat(existing), ...flat(combined)] }
    return this
  }

  /** Alias for `filter`; the wire key is `filter`. */
  where(fn: (accessor: Accessor<R>) => Predicate | Predicate[]): this {
    return this.filter(fn)
  }

  /**
   * Traverse a declared relation. `pick` renames target fields (`{ tier: c => c.tier }`); the
   * renamed values are read back as `col('customer.tier')`.
   */
  expand<C extends AnyCollection>(
    alias: string,
    target: C,
    options: {
      required?: boolean
      pick?: (accessor: Accessor<Row<C>>) => Record<string, FieldRef | Expr>
      filter?: (accessor: Accessor<Row<C>>) => Predicate
    } = {},
  ): this {
    const targetAccessor = makeAccessor(collectionColumns(target.fields)) as unknown as Accessor<Row<C>>
    const select: Json = {}
    for (const [output, value] of Object.entries(options.pick?.(targetAccessor) ?? {})) {
      select[output] = unwrap(value)
    }
    const predicate = options.filter?.(targetAccessor)
    const spec: Json = {}
    if (options.required !== undefined) spec.required = options.required
    if (Object.keys(select).length) spec.select = select
    if (predicate) spec.filter = predicate.toJSON()
    this.doc.expand = { ...(this.doc.expand as Json | undefined), [alias]: spec }
    return this
  }

  select(fn: (accessor: Accessor<R>) => Record<string, unknown>): this {
    const produced = fn(this.accessor)
    const projection: Json = {}
    for (const [alias, value] of Object.entries(produced)) projection[alias] = unwrap(value)
    this.doc.select = projection
    return this
  }

  group<By extends Record<string, (accessor: Accessor<R>) => FieldRef<any> | Expr>, Agg extends Record<string, AggPick | Expr>>(spec: {
    by: By
    aggregate: Agg
  }): GroupedQuery<GroupRow<By, Agg>> {
    const groupBy: Json[] = []
    const groupNames: string[] = []
    for (const [alias, pick] of Object.entries(spec.by)) {
      groupBy.push({ expr: unwrap(pick(this.accessor)), as: alias })
      groupNames.push(alias)
    }
    const aggregate: Json = {}
    for (const [alias, value] of Object.entries(spec.aggregate)) {
      if (value instanceof AggPick) {
        aggregate[alias] = { [value.op]: aggregateField(value.pick, this.accessor) }
      } else {
        aggregate[alias] = unwrap(value)
      }
    }
    const next: Json = { ...this.doc, groupBy, aggregate }
    const accessor = makeAccessor([...groupNames, ...Object.keys(aggregate)]) as unknown as Accessor<
      GroupRow<By, Agg>
    >
    return new GroupedQuery<GroupRow<By, Agg>>(next, accessor)
  }

  /**
   * Join a CTE (or a collection) with an explicit `on` map, the form `@recursive` steps use:
   * `.joinCte('org_tree', { 'sales_reps.manager': 'org_tree.id' })`.
   */
  joinCte(name: string, on: Record<string, string>): this {
    this.doc.join = {
      collection: name,
      on: Object.fromEntries(Object.entries(on).map(([left, right]) => [left, { $ref: right }])),
    }
    return this
  }

  orderBy(...terms: Array<OrderTerm | Json | ((accessor: Accessor<R>) => OrderTerm | Json)>): this {
    this.doc.orderBy = terms.map((term) =>
      typeof term === 'function' ? orderTermJson(term(this.accessor)) : orderTermJson(term),
    )
    return this
  }

  limit(count: number): this {
    this.doc.limit = count
    return this
  }

  offset(count: number): this {
    this.doc.offset = count
    return this
  }

  distinct(): this {
    this.doc.distinct = true
    return this
  }

  /** The ApexQuery v2 document — the wire format both runtimes read. */
  toJSON(): Json {
    return serialise(this.doc)
  }

  /** The stage list, for debugging. The device compiles this document to SQL. */
  explain(): string {
    return describe(this.toJSON())
  }
}

/** The stage after `group`: `having`, `window` and a projection over the group aliases. */
export class GroupedQuery<G> extends QueryBuilder<G> {
  constructor(doc: Json, accessor: Accessor<G>) {
    super(doc, accessor)
  }

  having(fn: (accessor: Accessor<G>) => Predicate | Predicate[]): this {
    const produced = fn(this.accessor)
    const nodes = (Array.isArray(produced) ? produced : [produced]).map((entry) =>
      entry instanceof Predicate ? entry.toJSON() : (entry as unknown as Json),
    )
    this.doc.having = nodes.length === 1 ? nodes[0] : { $and: nodes }
    return this
  }

  /**
   * A window runs over the aggregated rows. The device refuses a window whose source is not
   * grouped, so the builder only offers it here.
   */
  window(fn: (builder: WindowBuilder) => Record<string, WindowSpec>): this {
    const built = fn(new WindowBuilder())
    const window: Json = {}
    for (const [alias, spec] of Object.entries(built)) window[alias] = spec.toJSON()
    this.doc.window = window
    return this
  }
}

/** `{"@recursive": {base, step, unionAll}}` — a CTE that walks a self-relation. */
export const recursive = (spec: {
  base: QueryBuilder<any> | Json
  step: QueryBuilder<any> | Json
  unionAll?: boolean
}): Json => ({
  '@recursive': {
    unionAll: spec.unionAll !== false,
    base: spec.base instanceof QueryBuilder ? spec.base.toJSON() : spec.base,
    step: spec.step instanceof QueryBuilder ? spec.step.toJSON() : spec.step,
  },
})

/** An inline `VALUES` table: `values(['month', 'weight'], [['2026-01', 1]])`. */
export const values = (columns: string[], rows: unknown[][]): Json => ({
  '@values': { columns, rows },
})

export class SetQuery {
  private readonly key: string
  private readonly parts: Json[]

  constructor(key: string, parts: Json[]) {
    this.key = key
    this.parts = parts
  }

  toJSON(): Json {
    return { [this.key]: this.parts }
  }

  explain(): string {
    return `${this.key} of ${this.parts.length} queries`
  }
}

const setQuery = (key: string, parts: Array<QueryBuilder<any> | Json>): SetQuery =>
  new SetQuery(key, parts.map((part) => (part instanceof QueryBuilder ? part.toJSON() : part)))

export const union = (...parts: Array<QueryBuilder<any> | Json>) => setQuery('@union', parts)
export const unionAll = (...parts: Array<QueryBuilder<any> | Json>) => setQuery('@unionAll', parts)
export const intersect = (...parts: Array<QueryBuilder<any> | Json>) => setQuery('@intersect', parts)
export const except = (...parts: Array<QueryBuilder<any> | Json>) => setQuery('@except', parts)

/** Start a query over a collection. */
export function query<C extends AnyCollection>(collection: C): QueryBuilder<Row<C>> {
  return new QueryBuilder<Row<C>>(
    collection,
    makeAccessor(collectionColumns(collection.fields)) as Accessor<Row<C>>,
  )
}

/** A document that only reads a named CTE (`{"collection": {"@ref": "name"}}`). */
export function queryRef(name: string): QueryBuilder<any> {
  return new QueryBuilder<any>({ collection: { '@ref': name } }, makeAccessor([]))
}
