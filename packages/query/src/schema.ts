/**
 * `@apex/query/schema` — the collection builder.
 *
 * `defineCollection(...).toJSON()` emits exactly the collection document the engine stores
 * (`apps/android` `CollectionSchema`, `WorkspaceMemoryDb` in the preview): a `fields` map, a
 * `relations` map, `policies`, `lookup`, `references` and `seed`. The TS is the source; the
 * JSON is generated, so a workspace never hand-maintains both.
 *
 * The engine has no per-collection table. A collection is a filtered view of `records`; a
 * `ref` is an edge in `_relations` (and the id in `records.data[<name>]`); a `many` is an id
 * array in `records.data[<name>]`. Field types are the engine's (`string`, `number`,
 * `boolean`, `date`, `select`, `json`), so `field.enum(...)` emits `select` + `options`
 * and `field.array(...)` emits `json`.
 */

export type Policy = 'public' | 'owner' | 'admin' | 'none'

export interface FieldOptions {
  required?: boolean
  unique?: boolean
  /** Index the `json_extract` of this field (`idx_n_<collection>_<field>`). */
  sqlIndexed?: boolean
  min?: number
  max?: number
  minLength?: number
  maxLength?: number
  pattern?: string
  default?: unknown
  uid?: string
  /** Read-only: the engine computes it (`total_cents`, …). */
  generated?: boolean
  description?: string
}

export type WireField = Record<string, unknown>

const wireOptions = (options: FieldOptions): WireField => {
  const wire: WireField = {}
  if (options.required !== undefined) wire.required = options.required
  if (options.unique !== undefined) wire.unique = options.unique
  if (options.sqlIndexed) wire.sql_indexed = true
  if (options.min !== undefined) wire.min = options.min
  if (options.max !== undefined) wire.max = options.max
  if (options.minLength !== undefined) wire.min_length = options.minLength
  if (options.maxLength !== undefined) wire.max_length = options.maxLength
  if (options.pattern !== undefined) wire.pattern = options.pattern
  if (options.default !== undefined) wire.default = options.default
  if (options.uid !== undefined) wire.uid = options.uid
  if (options.generated) wire.generated = true
  if (options.description !== undefined) wire.description = options.description
  return wire
}

/**
 * A field definition. `TValue` is the row's TypeScript type; it is a phantom parameter and
 * never reaches the wire.
 */
export class Field<TValue = unknown> {
  declare readonly __value?: TValue
  readonly wire: WireField

  constructor(wire: WireField) {
    this.wire = wire
  }

  private with(patch: WireField): this {
    return new Field({ ...this.wire, ...patch }) as this
  }

  required(): this {
    return this.with({ required: true })
  }

  optional(): this {
    return this.with({ required: false })
  }

  unique(): this {
    return this.with({ unique: true })
  }

  sqlIndexed(): this {
    return this.with({ sql_indexed: true })
  }

  uid(name: string): this {
    return this.with({ uid: name })
  }

  generated(): this {
    return this.with({ generated: true })
  }

  default(value: unknown): this {
    return this.with({ default: value })
  }

  toJSON(): WireField {
    return { ...this.wire }
  }
}

export class ArrayField<TValue> extends Field<TValue[]> {
  readonly of: Field<TValue>

  constructor(of: Field<TValue>) {
    super({ type: 'json' })
    this.of = of
  }
}

export class RefField<Target extends AnyCollection> extends Field<string> {
  readonly target: Target
  readonly mirrored: boolean

  constructor(target: Target, mirrored: boolean, wire: WireField) {
    super(wire)
    this.target = target
    this.mirrored = mirrored
  }

  /** Also store `<name>_id` as a scalar, so a filter can skip the edge traversal. */
  denormalized(): RefField<Target> {
    return new RefField(this.target, true, this.wire)
  }
}

export class ManyField<Target extends AnyCollection> extends Field<string[]> {
  readonly target: Target

  constructor(target: Target) {
    super({ type: 'json' })
    this.target = target
  }
}

export type AnyField = Field<any>

export type FieldMap = Record<string, AnyField>

/** The row type a collection's fields produce, before the engine's `id`/`created` columns. */
export type FieldsToRow<F extends FieldMap> = {
  [K in keyof F]: F[K] extends Field<infer TValue> ? TValue : never
}

export type Row<C> = C extends Collection<string, infer F>
  ? { id: string; created?: string; updated?: string } & FieldsToRow<F>
  : never

export interface CollectionPolicies {
  read?: Policy
  create?: Policy
  update?: Policy
  delete?: Policy
}

export interface LookupRule {
  field: string
  secondary?: string
}

export interface ReferenceRule {
  collection: string
  field: string
  match?: string
  restrictDelete?: boolean
  message?: string
}

export interface CollectionOptions<R> {
  /** Stable id the workspace assigns; the engine orders collections by it. */
  id?: number
  policies?: CollectionPolicies
  lookup?: LookupRule
  references?: ReferenceRule[]
  seed?: Array<Partial<R> & Record<string, unknown>>
  /**
   * Engine blocks the builder does not model — `aggregates`, `canonical`, `append` — merged
   * into the emitted `schema`. `fields`, `relations` and `policies` are derived and rejected.
   */
  schema?: Record<string, unknown>
}

export interface CollectionJson {
  id?: number
  name: string
  schema: {
    fields: Record<string, WireField>
    relations: Record<string, WireField>
    policies: Record<string, Policy>
    lookup?: { field: string; secondary_field?: string }
    references?: Array<Record<string, unknown>>
  }
  seed: Array<Record<string, unknown>>
}

export interface Collection<Name extends string, F extends FieldMap> {
  readonly name: Name
  readonly fields: F
  toJSON(): CollectionJson
}

export type AnyCollection = Collection<string, FieldMap>

const DEFAULT_POLICIES: Record<string, Policy> = {
  read: 'public',
  create: 'public',
  update: 'public',
  delete: 'public',
}

/**
 * Declare a collection. Refs and many-relations are split out of `fields` into the engine's
 * `relations` map; a ref's value stays in `records.data[<name>]` so `expand` can traverse it.
 */
export function defineCollection<Name extends string, F extends FieldMap>(
  name: Name,
  fields: F,
  options: CollectionOptions<FieldsToRow<F>> = {},
): Collection<Name, F> {
  const json: CollectionJson = {
    ...(options.id !== undefined ? { id: options.id } : {}),
    name,
    schema: {
      fields: {},
      relations: {},
      policies: { ...DEFAULT_POLICIES, ...options.policies },
    },
    seed: (options.seed ?? []) as Array<Record<string, unknown>>,
  }

  for (const [fieldName, spec] of Object.entries(fields)) {
    if (spec instanceof ManyField) {
      json.schema.fields[fieldName] = { type: 'json' }
      json.schema.relations[fieldName] = {
        target_collection: spec.target.name,
        relation_type: 'many',
        uid: `${name}_${fieldName}`,
      }
      continue
    }
    if (spec instanceof RefField) {
      json.schema.fields[fieldName] = { type: 'string' }
      json.schema.relations[fieldName] = {
        target_collection: spec.target.name,
        relation_type: 'one',
        uid: `${name}_${fieldName}`,
      }
      if (spec.mirrored) {
        json.schema.fields[`${fieldName}_id`] = { type: 'string' }
      }
      continue
    }
    json.schema.fields[fieldName] = spec.toJSON()
  }

  if (options.lookup) {
    json.schema.lookup = {
      field: options.lookup.field,
      ...(options.lookup.secondary ? { secondary_field: options.lookup.secondary } : {}),
    }
  }
  if (options.references?.length) {
    json.schema.references = options.references.map((rule) => ({
      collection: rule.collection,
      field: rule.field,
      ...(rule.match ? { match: rule.match } : {}),
      ...(rule.restrictDelete ? { restrict_delete: true } : {}),
      ...(rule.message ? { message: rule.message } : {}),
    }))
  }

  for (const [key, value] of Object.entries(options.schema ?? {})) {
    if (key === 'fields' || key === 'relations' || key === 'policies') {
      throw new Error(`defineCollection: '${key}' is derived from the field map, not a schema block`)
    }
    ;(json.schema as Record<string, unknown>)[key] = value
  }

  return { name, fields, toJSON: () => json }
}

/** Field factories. `field.text()` is `type: "string"`, the engine's scalar type. */
export const field = {
  text: (options: FieldOptions = {}) => new Field<string>({ type: 'string', ...wireOptions(options) }),
  uuid: (options: FieldOptions = {}) => new Field<string>({ type: 'string', ...wireOptions(options) }),
  number: (options: FieldOptions = {}) => new Field<number>({ type: 'number', ...wireOptions(options) }),
  numeric: (_precision: number, _scale: number, options: FieldOptions = {}) =>
    new Field<number>({ type: 'number', ...wireOptions(options) }),
  bigint: (options: FieldOptions = {}) => new Field<number>({ type: 'number', ...wireOptions(options) }),
  boolean: (options: FieldOptions = {}) => new Field<boolean>({ type: 'boolean', ...wireOptions(options) }),
  /** ISO-8601 text; the engine stores dates as text and v2 compares them as timestamps. */
  timestamptz: (options: FieldOptions = {}) => new Field<string>({ type: 'date', ...wireOptions(options) }),
  date: (options: FieldOptions = {}) => new Field<string>({ type: 'date', ...wireOptions(options) }),
  enum: <const V extends readonly [string, ...string[]]>(
    ...values: V
  ) => new Field<V[number]>({ type: 'select', options: [...values] }),
  array: <T>(of: Field<T>) => new ArrayField<T>(of),
  json: <T = unknown>(options: FieldOptions = {}) =>
    new Field<T>({ type: 'json', ...wireOptions(options) }),
  /** An edge to another collection; the value is the target id in `records.data[<name>]`. */
  ref: <C extends AnyCollection>(target: C) => new RefField<C>(target, false, { type: 'string' }),
  /** An id array of another collection in `records.data[<name>]`. */
  many: <C extends AnyCollection>(target: C) => new ManyField<C>(target),
}
