# Collection schema

A collection document is what the workspace ships and what the engine imports:

```json
{
  "id": 2,
  "name": "orders",
  "schema": {
    "fields": {
      "status": { "type": "select", "options": ["open", "closed"], "uid": "orders_status" },
      "total":  { "type": "number", "min": 0 },
      "tags":   { "type": "json" }
    },
    "relations": {
      "customer": { "target_collection": "customers", "relation_type": "one", "uid": "orders_customer" }
    },
    "policies": { "read": "public", "create": "public", "update": "public", "delete": "public" },
    "lookup": { "field": "status", "secondary_field": "total" },
    "references": []
  },
  "seed": []
}
```

## Field types

The engine's own types, not SQL types:

| Type | Meaning | Row value |
| :--- | :--- | :--- |
| `string` / `text` | text | string |
| `number` | numeric | number |
| `boolean` | `0`/`1` | boolean |
| `date` | ISO-8601 text | string |
| `select` | closed set in `options` | string |
| `json` | object or array | parsed value |
| `email`, `url`, `file`, `blob`, `owner`, `vector`, `geopoint` | engine-provided | as stored |

There is no `enum`, `array`, `uuid`, `numeric(p,s)`, `bigint` or `timestamptz` type. The
builder maps the familiar names onto these: `field.enum('a','b')` → `select` + `options`,
`field.array(...)` → `json`, `field.uuid()` → `string`, `field.timestamptz()` → `date`.

## Field options

| Key | Effect |
| :--- | :--- |
| `required` | rejects a write without it |
| `unique` | expression UNIQUE index on `json_extract(data, '$.<field>')` |
| `sql_indexed` | plain index on the same expression |
| `min` / `max` | numeric bounds |
| `min_length` / `max_length` / `pattern` | text bounds |
| `default` | value written when the key is absent |
| `generated` | read-only; the engine computes it |
| `uid` | stable identifier the card layer uses |

## Relations

`relations` declares the edges; `fields` still declares the value that stores the id, so a
write is validated and `expand` can traverse.

| Relation | Row stores | `expand` |
| :--- | :--- | :--- |
| `relation_type: "one"` | the target id under the relation name | join on `target.id = data['<name>']` |
| `relation_type: "many"` | an id array under the relation name | join on `target.id IN json_each(data['<name>'])` |

`relation_type: "many"` is an id array on the owner, not a reverse foreign key on the child.
A `cascade_on_target_delete`, `has_properties` or `sql_indexed` relation also gets a
`_relations` row so the engine can enforce the cascade.

## Policies, lookup, references, seed

- `policies` gate read/create/update/delete (`public`, `owner`, `admin`, `none`).
- `lookup` names the field a scanner or search resolves (`field`, optional `secondary_field`).
- `references` are delete guards: `{collection, field, match, restrict_delete, message}`.
- `seed` rows are inserted the first time the collection is created, so a demo workspace
  needs no Kotlin seed data.

## Building a schema in TypeScript

`@apex/query/schema` emits exactly this document — see [builder.md](builder.md). The TS is the
source; `toJSON()` is what the workspace bundle ships, so a collection is never maintained
twice.
