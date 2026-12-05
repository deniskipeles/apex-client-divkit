/**
 * ApexQuery v2 for the browser preview.
 *
 * The Android engine compiles a v2 document to one SQLite statement
 * (`engine/db/query/V2Compiler.kt`). The preview has no SQLite, so this module evaluates the
 * same document over `WorkspaceMemoryDb` rows with the same semantics: `params`, named
 * queries, `@ref`, `@query`, `expand`, `groupBy`/`aggregate`/`having`, `window`, set
 * operations, `@recursive`, `@values`, `@case`, `@cast` and the `$fn` grammar.
 *
 * A tool that only exists on the device reports `unavailable`; this interpreter never
 * fabricates a result.
 */

export type V2Row = Record<string, unknown>

export interface V2FieldSchema {
  type?: string
}

export interface V2RelationSchema {
  target_collection: string
  relation_type?: string
}

export interface V2CollectionSchema {
  fields?: Record<string, V2FieldSchema>
  relations?: Record<string, V2RelationSchema>
}

export interface V2Database {
  has(name: string): boolean
  schema(name: string): V2CollectionSchema | undefined
  query(name: string, options?: { limit?: number; offset?: number }): V2Row[]
}

export interface V2Options {
  now?: () => number
}

const SET_OP_KEYS = [
  '@union',
  '@unionAll',
  '@union_all',
  '@intersect',
  '@except',
  'union',
  'unionAll',
  'union_all',
  'intersect',
  'except',
]

const V2_KEYS = [
  'params',
  'queries',
  'expand',
  'aggregate',
  'having',
  'window',
  'groupBy',
  'union',
  'unionAll',
  'union_all',
  'intersect',
  'except',
  '@recursive',
  '$recursive',
  '$union',
  '$unionAll',
  '$values',
  '$query',
  '$ref',
  '@union',
  '@unionAll',
  '@intersect',
  '@except',
  '@values',
  '@query',
  '@ref',
]

/** A many-relation / JSON array column arrives as an array or as its stored JSON text. */
export function asList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String)
  if (typeof value === 'string' && value.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed)) return parsed.map(String)
    } catch {
      // fall through: a literal string, not JSON
    }
  }
  if (value === null || value === undefined) return []
  return [String(value)]
}

export function isV2Query(doc: Record<string, unknown>): boolean {
  if (V2_KEYS.some((key) => key in doc)) return true
  if (doc.select && typeof doc.select === 'object' && !Array.isArray(doc.select)) return true
  if (doc.collection && typeof doc.collection === 'object') return true
  if (doc.from && typeof doc.from === 'object') return true
  return false
}

const DIRECTIVE_NAMES = new Set([
  'param', 'now', 'interval', 'literal', 'raw', 'ref', 'query', 'case', 'cast', 'fn', 'values',
])

function hasDirective(value: unknown, name: string): boolean {
  return (
    !!value &&
    typeof value === 'object' &&
    (`@${name}` in (value as object) || `$${name}` in (value as object))
  )
}

function directive(value: Record<string, unknown>, name: string): unknown {
  return value[`@${name}`] ?? value[`$${name}`]
}

interface Ctx {
  db: V2Database
  params: Record<string, unknown>
  named: Map<string, V2Row[]>
  now: () => number
  recursionGuard: number
}

export function executeV2Query(
  db: V2Database,
  doc: Record<string, unknown>,
  options: V2Options = {},
): V2Row[] {
  const ctx: Ctx = {
    db,
    params: (doc.params as Record<string, unknown>) ?? {},
    named: new Map(),
    now: options.now ?? (() => Date.now()),
    recursionGuard: 0,
  }
  const queries = doc.queries
  if (queries && typeof queries === 'object') {
    for (const [name, spec] of Object.entries(queries as Record<string, unknown>)) {
      registerNamed(name, spec as Record<string, unknown>, ctx)
    }
  }
  const rows = evalNode(doc, ctx)
  return applyOrderLimit(doc, rows)
}

// ---------------------------------------------------------------- named queries

function registerNamed(name: string, doc: Record<string, unknown>, ctx: Ctx): void {
  if (hasDirective(doc, 'recursive')) {
    ctx.named.set(
      name,
      evalRecursive(name, directive(doc, 'recursive') as Record<string, unknown>, ctx),
    )
    return
  }
  if (hasDirective(doc, 'values')) {
    ctx.named.set(name, evalValues(directive(doc, 'values') as Record<string, unknown>))
    return
  }
  ctx.named.set(name, evalNode(doc, ctx))
}

function evalValues(spec: Record<string, unknown>): V2Row[] {
  const columns = Array.isArray(spec.columns) ? (spec.columns as string[]) : []
  const rows = Array.isArray(spec.rows) ? (spec.rows as unknown[][]) : []
  return rows.map((row) => {
    const out: V2Row = {}
    columns.forEach((column, index) => {
      out[column] = row[index]
    })
    return out
  })
}

function evalRecursive(cte: string, spec: Record<string, unknown>, ctx: Ctx): V2Row[] {
  const base = evalNode((spec.base as Record<string, unknown>) ?? {}, ctx)
  const stepDoc = (spec.step as Record<string, unknown>) ?? {}
  const unionAll = spec.unionAll !== false
  const all: V2Row[] = [...base]
  let frontier = [...base]
  let iterations = 0
  while (frontier.length > 0 && iterations < 200) {
    iterations += 1
    ctx.named.set('__recursive_step__', frontier)
    const next = evalNode(stepDoc, ctx, undefined, cte)
    const seen = new Set(all.map((row) => rowKey(row)))
    const added = next.filter((row) => !seen.has(rowKey(row)))
    if (added.length === 0) break
    all.push(...added)
    frontier = added
  }
  if (!unionAll) {
    const unique = new Map<string, V2Row>()
    for (const row of all) if (!unique.has(rowKey(row))) unique.set(rowKey(row), row)
    return [...unique.values()]
  }
  return all
}

// ---------------------------------------------------------------- nodes

function evalNode(
  doc: Record<string, unknown>,
  ctx: Ctx,
  outer?: V2Row,
  recursionName?: string,
): V2Row[] {
  const setOp = SET_OP_KEYS.find((key) => key in doc)
  if (setOp) return evalSetOp(doc[setOp], setOp, ctx, outer)

  const from = (doc.collection ?? doc.from) as unknown
  let rows: V2Row[]
  let collection: string | undefined
  let isRef = false

  if (typeof from === 'string') {
    collection = from
    rows = loadCollection(ctx, from)
  } else if (hasDirective(from, 'ref')) {
    isRef = true
    const ref = String(directive(from as Record<string, unknown>, 'ref'))
    if (recursionName && ref === recursionName) {
      rows = ctx.named.get('__recursive_step__') ?? []
    } else {
      const resolved = ctx.named.get(ref)
      if (!resolved) throw new Error(`Unknown query '@ref ${ref}'`)
      rows = resolved
    }
    rows = rows.map((row) => ({ ...row }))
  } else if (hasDirective(from, 'values')) {
    isRef = true
    rows = evalValues(directive(from as Record<string, unknown>, 'values') as Record<string, unknown>)
  } else {
    throw new Error("Missing 'collection' (a name or {\"@ref\": …})")
  }

  // A recursive step joins the CTE being defined; the frontier rows arrive pre-joined.
  const join = doc.join as Record<string, unknown> | undefined
  if (join) {
    const name = String(join.collection ?? directive(join, 'ref') ?? '')
    const joined = recursionName && name === recursionName
      ? (ctx.named.get('__recursive_step__') ?? [])
      : loadCollection(ctx, name)
    const on = (join.on as Record<string, unknown>) ?? {}
    const next: V2Row[] = []
    for (const row of rows) {
      for (const other of joined) {
        const merged = mergeRows(row, collection ?? 'base', name, other)
        if (evalPredicate(on, ctx, merged)) next.push(merged)
      }
    }
    rows = next
  }

  const expands: Record<string, V2Row> = {}
  const expandSpec = doc.expand as Record<string, unknown> | undefined
  if (expandSpec) {
    for (const [name, raw] of Object.entries(expandSpec)) {
      const spec = (raw as Record<string, unknown>) ?? {}
      const relation = collection ? ctx.db.schema(collection)?.relations?.[name] : undefined
      if (!collection || !relation) {
        throw new Error(`'${name}' is not a relation on '${collection ?? '?'}'`)
      }
      const targetRows = loadCollection(ctx, relation.target_collection)
      const required = spec.required === true
      const select = spec.select as Record<string, unknown> | undefined
      const filtered = targetRows.filter((target) =>
        spec.filter ? evalPredicate(spec.filter, ctx, target) : true,
      )
      const next: V2Row[] = []
      for (const row of rows) {
        const links = asList(row[name])
        const matches = filtered.filter((target) => links.includes(String(target.id)))
        if (matches.length === 0) {
          if (required) continue
          next.push(row)
          continue
        }
        for (const match of matches) {
          const expanded: V2Row = { ...match }
          if (select) {
            for (const [output, input] of Object.entries(select)) {
              expanded[output] = match[String(input)]
            }
          }
          expands[name] = expanded
          next.push({ ...row, [name]: expanded })
        }
      }
      rows = next
    }
  }

  const where = doc.filter ?? doc.where
  if (where) rows = rows.filter((row) => evalPredicate(where, ctx, row, expands))

  if ('window' in doc && !('aggregate' in doc) && !isRef) {
    throw new Error("'window' needs an aggregated source: group first, then window")
  }
  if ('aggregate' in doc) {
    rows = evalAggregate(doc, ctx, rows, expands)
  } else if ('groupBy' in doc) {
    throw new Error("'groupBy' requires 'aggregate'")
  }
  if ('window' in doc) {
    rows = evalWindow(doc.window as Record<string, unknown>, rows)
  }

  const select = doc.select
  if (select) {
    rows = rows.map((row) => evalSelect(select, ctx, row, expands))
  } else if (typeof doc.field === 'string') {
    rows = rows.map((row) => ({ [doc.field as string]: row[doc.field as string] }))
  } else {
    rows = rows.map((row) => stripExpanded(row, expands))
  }
  return rows
}

function evalSetOp(
  raw: unknown,
  key: string,
  ctx: Ctx,
  outer?: V2Row,
): V2Row[] {
  const parts = Array.isArray(raw) ? raw : [raw]
  const results = parts.map((part) => evalNode(part as Record<string, unknown>, ctx, outer))
  if (key.toLowerCase().includes('unionall') || key.toLowerCase().includes('union_all')) {
    return results.flat()
  }
  if (key.toLowerCase().includes('union')) {
    const unique = new Map<string, V2Row>()
    for (const row of results.flat()) if (!unique.has(rowKey(row))) unique.set(rowKey(row), row)
    return [...unique.values()]
  }
  const [first, ...rest] = results
  if (!first) return []
  if (key.toLowerCase().includes('intersect')) {
    return first.filter((row) => rest.every((other) => other.some((candidate) => rowKey(candidate) === rowKey(row))))
  }
  return first.filter((row) => rest.every((other) => !other.some((candidate) => rowKey(candidate) === rowKey(row))))
}

function evalAggregate(
  doc: Record<string, unknown>,
  ctx: Ctx,
  rows: V2Row[],
  expands: Record<string, V2Row>,
): V2Row[] {
  const groups = Array.isArray(doc.groupBy) ? (doc.groupBy as unknown[]) : []
  if (groups.length === 0) throw new Error("'aggregate' needs 'groupBy'")
  const aggregate = (doc.aggregate as Record<string, unknown>) ?? {}

  const buckets = new Map<string, V2Row[]>()
  for (const row of rows) {
    const keyRow: V2Row = {}
    const keyParts: string[] = []
    for (const [index, group] of groups.entries()) {
      const alias = groupAlias(group, index)
      const value = evalGroupExpr(group, ctx, row, expands)
      keyRow[alias] = value
      keyParts.push(String(value))
    }
    const key = keyParts.join('\u0000')
    const bucket = buckets.get(key)
    if (bucket) bucket.push(row)
    else buckets.set(key, [row])
  }

  const out: V2Row[] = []
  for (const bucket of buckets.values()) {
    const result: V2Row = {}
    for (const [index, group] of groups.entries()) {
      const alias = groupAlias(group, index)
      result[alias] = evalGroupExpr(group, ctx, bucket[0], expands)
    }
    for (const [alias, expr] of Object.entries(aggregate)) {
      result[alias] = evalAggregateExpr(expr, ctx, bucket, expands)
    }
    if (doc.having && !evalPredicate(doc.having, ctx, result)) continue
    out.push(result)
  }
  return out
}

function evalWindow(spec: Record<string, unknown>, rows: V2Row[]): V2Row[] {
  const out = rows.map((row) => ({ ...row }))
  for (const [alias, raw] of Object.entries(spec)) {
    const win = raw as Record<string, unknown>
    const fn = String(win.fn ?? '')
    const field = win.field ? String(win.field) : undefined
    const partitions = new Map<string, number[]>()
    out.forEach((row, index) => {
      const key = (Array.isArray(win.partitionBy) ? (win.partitionBy as string[]) : [])
        .map((name) => String(row[name]))
        .join('\u0000')
      const bucket = partitions.get(key)
      if (bucket) bucket.push(index)
      else partitions.set(key, [index])
    })
    for (const indexes of partitions.values()) {
      const ordered = [...indexes].sort((left, right) => compareByOrder(out[left], out[right], win.orderBy))
      ordered.forEach((rowIndex, position) => {
        out[rowIndex][alias] = windowValue(fn, field, win, ordered, position, out)
      })
    }
  }
  return out
}

function windowValue(
  fn: string,
  field: string | undefined,
  win: Record<string, unknown>,
  ordered: number[],
  position: number,
  rows: V2Row[],
): unknown {
  // `rank`/`dense_rank` order by `orderBy`, so the sort column supplies their values.
  const orderField = field ?? firstOrderField(win.orderBy)
  const values = ordered.map((index) => Number(rows[index][orderField ?? 'id']))
  switch (fn.toLowerCase()) {
    case 'row_number':
      return position + 1
    case 'rank': {
      const current = values[position]
      return values.filter((value) => value > current).length + 1
    }
    case 'dense_rank': {
      const distinct = [...new Set(values)].sort((left, right) => right - left)
      return distinct.indexOf(values[position]) + 1
    }
    case 'ntile':
      return Math.floor((position * Number(win.buckets ?? 4)) / ordered.length) + 1
    case 'lag': {
      const offset = Number(win.offset ?? 1)
      return position - offset >= 0 ? rows[ordered[position - offset]][field ?? ''] : null
    }
    case 'lead': {
      const offset = Number(win.offset ?? 1)
      return position + offset < ordered.length ? rows[ordered[position + offset]][field ?? ''] : null
    }
    case 'first_value':
      return rows[ordered[0]][field ?? '']
    case 'last_value':
      return rows[ordered[ordered.length - 1]][field ?? '']
    default: {
      const frame = win.frame as Record<string, unknown> | undefined
      const preceding = Number(frame?.preceding ?? 0)
      const following = Number(frame?.following ?? 0)
      const start = Math.max(0, position - preceding)
      const end = Math.min(values.length - 1, position + following)
      const slice = values.slice(start, end + 1)
      switch (fn.toLowerCase()) {
        case 'sum':
          return slice.reduce((total, value) => total + value, 0)
        case 'avg':
          return slice.length === 0 ? null : slice.reduce((total, value) => total + value, 0) / slice.length
        case 'min':
          return Math.min(...slice)
        case 'max':
          return Math.max(...slice)
        case 'count':
          return slice.length
        default:
          throw new Error(`Unknown window function '${fn}'`)
      }
    }
  }
}

// ---------------------------------------------------------------- projection

function evalSelect(
  select: unknown,
  ctx: Ctx,
  row: V2Row,
  expands: Record<string, V2Row>,
): V2Row {
  const out: V2Row = {}
  if (Array.isArray(select)) {
    select.forEach((entry, index) => {
      if (typeof entry === 'string') {
        out[entry.split('.').pop() ?? entry] = evalExpr(entry, ctx, row, expands)
      } else if (entry && typeof entry === 'object') {
        const spec = entry as Record<string, unknown>
        const expr = spec.expr ?? spec.field
        const alias = String(spec.as ?? spec.field ?? `col${index}`)
        out[alias] = evalExpr(expr, ctx, row, expands)
      }
    })
    return out
  }
  for (const [alias, expr] of Object.entries(select as Record<string, unknown>)) {
    out[alias] = evalExpr(expr, ctx, row, expands)
  }
  return out
}

function stripExpanded(row: V2Row, expands: Record<string, V2Row>): V2Row {
  const out: V2Row = {}
  for (const [key, value] of Object.entries(row)) {
    if (key in expands) continue
    out[key] = value
  }
  return out
}

// ---------------------------------------------------------------- expressions

/**
 * Value position (a filter's right-hand side): a bare string is a literal, not a column.
 * Expression position (`select`, `$op` args) keeps the SQL rule where strings are refs.
 */
function evalValue(expr: unknown, ctx: Ctx, row: V2Row, expands: Record<string, V2Row>): unknown {
  if (typeof expr === 'string') return expr
  return evalExpr(expr, ctx, row, expands)
}

function evalExpr(expr: unknown, ctx: Ctx, row: V2Row, expands: Record<string, V2Row>): unknown {
  if (expr === null || expr === undefined) return null
  if (typeof expr === 'number' || typeof expr === 'boolean') return expr
  if (typeof expr === 'string') return resolveRef(expr, row, expands)
  if (Array.isArray(expr)) return expr.map((item) => evalExpr(item, ctx, row, expands))
  if (typeof expr !== 'object') return null

  const entries = Object.entries(expr as Record<string, unknown>)
  if (entries.length === 0) return null
  const [key, value] = entries[0]
  const name = key.replace(/^[@$]/, '')
  if (!DIRECTIVE_NAMES.has(name)) {
    if (key.startsWith('$') || key.startsWith('_')) {
      return evalOperator(key, value, ctx, row, expands)
    }
    return evalOperator('$eq', [key, value], ctx, row, expands)
  }

  switch (name) {
    case 'param':
      return resolveParam(ctx, String(value))
    case 'now':
      return ctx.now()
    case 'interval':
      return intervalMillis(value as Record<string, unknown>, ctx)
    case 'literal':
      // Preserve the literal's type: `@literal: 0` is the number 0, not "0".
      return value
    case 'raw':
      throw new Error('@raw has no browser equivalent; use a supported primitive')
    case 'ref': {
      const rows = ctx.named.get(String(value))
      if (!rows) throw new Error(`Unknown query '@ref ${value}'`)
      return rows[0] ? Object.values(rows[0])[0] : null
    }
    case 'query': {
      const rows = evalNode(value as Record<string, unknown>, ctx, row)
      const first = rows[0]
      if (!first) return null
      return Object.values(first)[0] ?? null
    }
    case 'case': {
      const spec = value as Record<string, unknown>
      for (const entry of (spec.cases as Array<Record<string, unknown>>) ?? []) {
        if (evalPredicate(entry.when, ctx, row, expands)) {
          return evalValue(entry.then, ctx, row, expands)
        }
      }
      return spec.else === undefined ? null : evalValue(spec.else, ctx, row, expands)
    }
    case 'cast': {
      const spec = value as Record<string, unknown>
      const inner = evalExpr(spec.value, ctx, row, expands)
      const to = String(spec.to ?? 'text').toLowerCase()
      if (['int', 'integer', 'bigint', 'long'].includes(to)) return Math.trunc(Number(inner))
      if (['real', 'double', 'float', 'numeric', 'decimal', 'number'].includes(to)) return Number(inner)
      return inner === null || inner === undefined ? null : String(inner)
    }
    case 'fn':
      return evalFunction(value as Record<string, unknown>, ctx, row, expands)
    case 'values':
      throw new Error('@values is a named query, not an expression')
    default:
      return evalOperator(key, value, ctx, row, expands)
  }
}

function evalFunction(
  spec: Record<string, unknown>,
  ctx: Ctx,
  row: V2Row,
  expands: Record<string, V2Row>,
): unknown {
  const name = String(spec.name ?? '')
  const args = Array.isArray(spec.args) ? (spec.args as unknown[]) : []
  return evalOperator(`$${name}`, args, ctx, row, expands)
}

function evalOperator(
  key: string,
  value: unknown,
  ctx: Ctx,
  row: V2Row,
  expands: Record<string, V2Row>,
): unknown {
  const op = key.toLowerCase().replace(/^[$_]/, '')
  const args = Array.isArray(value) ? value : [value]
  const arg = (index: number) => evalExpr(args[index], ctx, row, expands)
  const numeric = (index: number) => Number(arg(index))

  switch (op) {
    case 'add':
      return args.reduce<number>((total, _, index) => total + numeric(index), 0)
    case 'sub':
      return numeric(0) - numeric(1)
    case 'mul':
      return args.reduce<number>((total, _, index) => total * numeric(index), 1)
    case 'div':
      return numeric(1) === 0 ? null : numeric(0) / numeric(1)
    case 'mod':
      return numeric(0) % numeric(1)
    case 'neg':
      return -numeric(0)
    case 'not':
      return !truthy(arg(0))
    case 'eq':
      return looseEquals(arg(0), arg(1))
    case 'ne':
      return !looseEquals(arg(0), arg(1))
    case 'gt':
      return compareValues(arg(0), arg(1)) > 0
    case 'gte':
      return compareValues(arg(0), arg(1)) >= 0
    case 'lt':
      return compareValues(arg(0), arg(1)) < 0
    case 'lte':
      return compareValues(arg(0), arg(1)) <= 0
    case 'and':
      return args.every((_, index) => truthy(arg(index)))
    case 'or':
      return args.some((_, index) => truthy(arg(index)))
    case 'round': {
      const digits = args.length > 1 ? numeric(1) : 0
      const factor = 10 ** digits
      return Math.round(numeric(0) * factor) / factor
    }
    case 'abs':
      return Math.abs(numeric(0))
    case 'lower':
      return String(arg(0) ?? '').toLowerCase()
    case 'upper':
      return String(arg(0) ?? '').toUpperCase()
    case 'length':
      return Array.isArray(arg(0)) ? (arg(0) as unknown[]).length : String(arg(0) ?? '').length
    case 'trim':
      return String(arg(0) ?? '').trim()
    case 'coalesce':
      return args.map((_, index) => arg(index)).find((candidate) => candidate !== null && candidate !== undefined) ?? null
    case 'concat':
      return args.map((_, index) => String(arg(index) ?? '')).join('')
    case 'date_trunc':
      return dateTrunc(String(args[0]), String(arg(1)))
    case 'year':
    case 'month':
    case 'day':
      return dateTrunc(op, String(arg(0)))
    case 'count':
    case 'sum':
    case 'avg':
    case 'min':
    case 'max':
    case 'countdistinct':
      return evalAggregateExpr({ [key]: value }, ctx, [row], expands)
    default:
      throw new Error(`Unknown operator '${key}'`)
  }
}

function evalAggregateExpr(
  expr: unknown,
  ctx: Ctx,
  rows: V2Row[],
  expands: Record<string, V2Row>,
): unknown {
  const entries = Object.entries((expr as Record<string, unknown>) ?? {})
  if (entries.length === 0) throw new Error('aggregate needs an operator')
  const [key, value] = entries[0]
  const op = key.toLowerCase().replace(/^[$_]/, '')
  if (value === '*') {
    if (op !== 'count') throw new Error("'*' is only valid for $count")
    return rows.length
  }
  const values = rows.map((row) => evalExpr(value, ctx, row, expands))
  switch (op) {
    case 'sum':
      return values.reduce<number>((total, item) => total + Number(item ?? 0), 0)
    case 'avg':
      return values.length === 0 ? null : values.reduce<number>((total, item) => total + Number(item ?? 0), 0) / values.length
    case 'min':
      return values.reduce((best, item) => (compareValues(item, best) < 0 ? item : best), values[0])
    case 'max':
      return values.reduce((best, item) => (compareValues(item, best) > 0 ? item : best), values[0])
    case 'count':
      return values.filter((item) => item !== null && item !== undefined).length
    case 'countdistinct':
      return new Set(values.map((item) => String(item))).size
    default:
      throw new Error(`Unknown aggregate '${key}'`)
  }
}

function resolveRef(name: string, row: V2Row, expands: Record<string, V2Row>): unknown {
  // A join stores qualified keys (`reps.manager`, `org.id`) directly on the merged row.
  if (Object.prototype.hasOwnProperty.call(row, name)) return row[name]
  const dot = name.indexOf('.')
  if (dot > 0) {
    const prefix = name.slice(0, dot)
    const field = name.slice(dot + 1)
    const nested = row[prefix]
    if (nested && typeof nested === 'object') return (nested as V2Row)[field] ?? null
    const expanded = expands[prefix]
    if (expanded) return expanded[field] ?? null
    return null
  }
  return row[name] ?? null
}

function resolveParam(ctx: Ctx, name: string): unknown {
  if (!(name in ctx.params)) throw new Error(`Unknown parameter '${name}'`)
  const value = ctx.params[name]
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const spec = value as Record<string, unknown>
    if (hasDirective(spec, 'now')) return ctx.now()
    if (hasDirective(spec, 'interval')) {
      return intervalMillis(directive(spec, 'interval') as Record<string, unknown>, ctx)
    }
  }
  return value
}

function intervalMillis(spec: Record<string, unknown>, ctx: Ctx): number {
  const unit = String(spec.unit ?? 'day').toLowerCase()
  const amount = Number(spec.amount ?? 0)
  const anchor = hasDirective(spec.anchor, 'now')
    ? ctx.now()
    : Number(spec.anchor ?? ctx.now())
  const date = new Date(anchor)
  switch (unit) {
    case 'year':
      date.setUTCFullYear(date.getUTCFullYear() + amount)
      break
    case 'month':
      date.setUTCMonth(date.getUTCMonth() + amount)
      break
    case 'week':
      date.setUTCDate(date.getUTCDate() + amount * 7)
      break
    case 'day':
      date.setUTCDate(date.getUTCDate() + amount)
      break
    case 'hour':
      date.setUTCHours(date.getUTCHours() + amount)
      break
    case 'minute':
      date.setUTCMinutes(date.getUTCMinutes() + amount)
      break
    default:
      date.setUTCSeconds(date.getUTCSeconds() + amount)
  }
  return date.getTime()
}

// ---------------------------------------------------------------- predicates

function evalPredicate(
  spec: unknown,
  ctx: Ctx,
  row: V2Row,
  expands: Record<string, V2Row> = {},
): boolean {
  if (Array.isArray(spec)) {
    return spec.every((entry) => evalPredicate(entry, ctx, row, expands))
  }
  if (spec === null || spec === undefined) return true
  if (typeof spec !== 'object') return truthy(evalExpr(spec, ctx, row, expands))

  const parts: boolean[] = []
  for (const [key, value] of Object.entries(spec as Record<string, unknown>)) {
    const lower = key.toLowerCase()
    if (lower === '$and' || lower === 'and') {
      parts.push((value as unknown[]).every((entry) => evalPredicate(entry, ctx, row, expands)))
    } else if (lower === '$or' || lower === 'or') {
      parts.push((value as unknown[]).some((entry) => evalPredicate(entry, ctx, row, expands)))
    } else if (lower === '$not' || lower === 'not') {
      parts.push(!evalPredicate(value, ctx, row, expands))
    } else if (lower === '$expr') {
      parts.push(truthy(evalExpr(value, ctx, row, expands)))
    } else if (key.startsWith('$') || key.startsWith('_')) {
      parts.push(truthy(evalOperator(key, value, ctx, row, expands)))
    } else {
      parts.push(evalFieldCondition(key, value, ctx, row, expands))
    }
  }
  return parts.every(Boolean)
}

function evalFieldCondition(
  name: string,
  spec: unknown,
  ctx: Ctx,
  row: V2Row,
  expands: Record<string, V2Row>,
): boolean {
  const actual = resolveRef(name, row, expands)
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    return looseEquals(actual, evalValue(spec, ctx, row, expands))
  }
  const entries = Object.entries(spec as Record<string, unknown>)
  const [key, value] = entries[0]
  const op = key.toLowerCase().replace(/^[$_]/, '')
  const right = () => evalValue(value, ctx, row, expands)

  switch (op) {
    case 'ref': {
      const ref = typeof value === 'string'
        ? value
        : directive(value as Record<string, unknown>, 'ref')
      return looseEquals(actual, resolveRef(String(ref), row, expands))
    }
    case 'eq':
      return looseEquals(actual, right())
    case 'neq':
    case 'ne':
      return !looseEquals(actual, right())
    case 'gt':
      return compareValues(actual, right()) > 0
    case 'gte':
      return compareValues(actual, right()) >= 0
    case 'lt':
      return compareValues(actual, right()) < 0
    case 'lte':
      return compareValues(actual, right()) <= 0
    case 'like':
      return likeMatch(actual, right())
    case 'contains':
      return String(actual ?? '').toLowerCase().includes(String(right() ?? '').toLowerCase())
    case 'null':
      return value === false ? actual !== null && actual !== undefined : actual === null || actual === undefined
    case 'notnull':
      return actual !== null && actual !== undefined
    case 'between': {
      const [low, high] = value as unknown[]
      return compareValues(actual, evalValue(low, ctx, row, expands)) >= 0 &&
        compareValues(actual, evalValue(high, ctx, row, expands)) <= 0
    }
    case 'in':
      return membership(actual, value, ctx, row, expands, false)
    case 'nin':
      return membership(actual, value, ctx, row, expands, true)
    case 'anyin':
    case 'allin':
    case 'nonein': {
      const wanted = arrayValue(value, ctx, row, expands)
      const list = asList(actual)
      if (op === 'anyin') return list.some((item) => wanted.includes(item))
      if (op === 'nonein') return !list.some((item) => wanted.includes(item))
      return wanted.every((item) => list.includes(item))
    }
    default:
      throw new Error(`Unknown filter operator '${key}'`)
  }
}

function membership(
  actual: unknown,
  value: unknown,
  ctx: Ctx,
  row: V2Row,
  expands: Record<string, V2Row>,
  negate: boolean,
): boolean {
  if (value && typeof value === 'object' && '@ref' in (value as object)) {
    const rows = ctx.named.get(String((value as Record<string, unknown>)['@ref']))
    if (!rows) throw new Error(`Unknown query '@ref ${String((value as Record<string, unknown>)['@ref'])}'`)
    const column = rows[0] ? Object.keys(rows[0])[0] : undefined
    const found = column ? rows.some((candidate) => looseEquals(candidate[column], actual)) : false
    return negate ? !found : found
  }
  if (hasDirective(value, 'query')) {
    const rows = evalNode(directive(value as Record<string, unknown>, 'query') as Record<string, unknown>, ctx, row)
    const found = rows.some((candidate) => looseEquals(Object.values(candidate)[0], actual))
    return negate ? !found : found
  }
  const items = arrayValue(value, ctx, row, expands)
  const found = items.includes(String(actual))
  return negate ? !found : found
}

function arrayValue(value: unknown, ctx: Ctx, row: V2Row, expands: Record<string, V2Row>): string[] {
  if (Array.isArray(value)) return value.map(String)
  const resolved = evalExpr(value, ctx, row, expands)
  return Array.isArray(resolved) ? resolved.map(String) : []
}

// ---------------------------------------------------------------- helpers

function loadCollection(ctx: Ctx, name: string): V2Row[] {
  if (!ctx.db.has(name)) throw new Error(`Unknown collection '${name}'`)
  return ctx.db.query(name, { limit: Number.MAX_SAFE_INTEGER }).map((row) => ({ ...row }))
}

function mergeRows(row: V2Row, baseName: string, name: string, other: V2Row): V2Row {
  const merged: V2Row = { ...row }
  for (const [key, value] of Object.entries(row)) merged[`${baseName}.${key}`] = value
  for (const [key, value] of Object.entries(other)) merged[`${name}.${key}`] = value
  return merged
}

function groupAlias(group: unknown, index: number): string {
  if (typeof group === 'string') return group
  const spec = (group as Record<string, unknown>) ?? {}
  return String(spec.as ?? `group${index}`)
}

function evalGroupExpr(
  group: unknown,
  ctx: Ctx,
  row: V2Row,
  expands: Record<string, V2Row>,
): unknown {
  if (typeof group === 'string') return resolveRef(group, row, expands)
  const spec = (group as Record<string, unknown>) ?? {}
  return evalExpr(spec.expr, ctx, row, expands)
}

function firstOrderField(orderBy: unknown): string | undefined {
  const first = Array.isArray(orderBy) ? orderBy[0] : undefined
  if (!first || typeof first !== 'object') return undefined
  return Object.keys(first as Record<string, unknown>)[0]
}

function applyOrderLimit(doc: Record<string, unknown>, rows: V2Row[]): V2Row[] {
  const orderBy = doc.orderBy
  const sort = doc.order_by ?? doc.sort
  let ordered = [...rows]
  if (Array.isArray(orderBy)) {
    ordered.sort((left, right) => compareByOrder(left, right, orderBy))
  } else if (typeof sort === 'string') {
    const entries = sort
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const [field, direction] = part.split(/\s+/)
        return { [field.replace(/^-/, '')]: direction?.toLowerCase() === 'desc' || field.startsWith('-') ? 'desc' : 'asc' }
      })
    ordered.sort((left, right) => compareByOrder(left, right, entries))
  }
  const offset = Number(doc.offset ?? 0)
  const limit = doc.limit === undefined ? undefined : Number(doc.limit)
  const end = limit === undefined ? undefined : offset + limit
  return ordered.slice(offset, end)
}

function compareByOrder(left: V2Row, right: V2Row, orderBy: unknown): number {
  const entries = Array.isArray(orderBy) ? orderBy : []
  for (const entry of entries) {
    const spec = (entry as Record<string, unknown>) ?? {}
    const [field, direction] = Object.entries(spec)[0] ?? []
    if (!field) continue
    const result = compareValues(left[field], right[field])
    if (result !== 0) return String(direction).toLowerCase() === 'desc' ? -result : result
  }
  return 0
}

function compareValues(left: unknown, right: unknown): number {
  const leftNull = left === null || left === undefined
  const rightNull = right === null || right === undefined
  if (leftNull && rightNull) return 0
  if (leftNull) return -1
  if (rightNull) return 1
  const leftNumber = typeof left === 'number' ? left : Number(left)
  const rightNumber = typeof right === 'number' ? right : Number(right)
  if (!Number.isNaN(leftNumber) && !Number.isNaN(rightNumber) && typeof left !== 'boolean' && typeof right !== 'boolean') {
    return leftNumber === rightNumber ? 0 : leftNumber < rightNumber ? -1 : 1
  }
  return String(left).localeCompare(String(right))
}

function looseEquals(left: unknown, right: unknown): boolean {
  if (left === null || left === undefined) return right === null || right === undefined
  if (right === null || right === undefined) return false
  if (typeof left === 'number' || typeof right === 'number') return Number(left) === Number(right)
  if (typeof left === 'boolean' || typeof right === 'boolean') return truthy(left) === truthy(right)
  return String(left) === String(right)
}

function truthy(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') return value.length > 0
  return value !== null && value !== undefined
}

function likeMatch(actual: unknown, pattern: unknown): boolean {
  const regex = new RegExp(
    `^${String(pattern ?? '')
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/%/g, '.*')
      .replace(/_/g, '.')}$`,
    'i',
  )
  return regex.test(String(actual ?? ''))
}

function dateTrunc(unit: string, value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  const numeric = Number(value)
  const date = Number.isNaN(numeric) ? new Date(String(value)) : new Date(numeric)
  if (Number.isNaN(date.getTime())) return null
  const pad = (input: number) => String(input).padStart(2, '0')
  const year = date.getUTCFullYear()
  switch (unit.toLowerCase()) {
    case 'year':
      return `${year}-01-01 00:00:00`
    case 'month':
      return `${year}-${pad(date.getUTCMonth() + 1)}-01 00:00:00`
    case 'day':
      return `${year}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} 00:00:00`
    case 'hour':
      return `${year}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:00:00`
    default:
      return date.toISOString().replace('T', ' ').slice(0, 19)
  }
}

function rowKey(row: V2Row): string {
  return JSON.stringify(row, Object.keys(row).sort())
}
