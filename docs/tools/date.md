# `date://` — date arithmetic and the native picker

DivKit 33 has no date/time picker and no date functions beyond `now`, `formatDate` and
`formatDateAsLocal`. `date://` fills both gaps without teaching cards SQL or Java time
formats: the engine parses, formats and does calendar arithmetic, and the host shows the
platform picker.

Like `icons://`, this is an **action scheme**, not a `tools://` capability. It has no
permission gate and publishes plain values.

## Operations

| URI | Primary output | Notes |
| :--- | :--- | :--- |
| `date://now?format=yyyy-MM-dd` | `date` | Also `iso`, `epoch_ms`, `year`, `month`, `day`, `day_of_week`. |
| `date://parse?value=2024-03-09` | `epoch_ms` | `INVALID` when the value cannot be parsed; `valid: false`. |
| `date://format?value=…&format=dd MMM yyyy` | `date` | `value` may be epoch millis or a date string. |
| `date://add?value=…&months=1` | `date` | `years`, `months`, `days`, `hours`, `minutes`. Month arithmetic clamps (31 Jan + 1 month = 29 Feb). |
| `date://diff?from=…&to=…&unit=days` | `diff` | `unit`: `days` (default), `hours`, `minutes`, `seconds`. Also `days`, `is_past`. |
| `date://compare?a=…&b=…` | `relation` | `BEFORE` / `AFTER` / `EQUAL`, plus `is_overdue`. |
| `date://pick?mode=date&out=user.date` | `date` | Native dialog. `mode`: `date`, `time`, `datetime`. `min` / `max` bound the selection. |

Accepted inputs: epoch millis, `yyyy-MM-dd`, `yyyy-MM-dd HH:mm[:ss]`, ISO-8601, and `HH:mm`
(today). `input_format` overrides the pattern; `tz` selects a zone (`local` by default).

## Output mapping

Every output is published as `user.date_<key>` so a card can bind it without extra
mapping. When the card names a target — `?out=<variable>`, `payload.var`,
`payload.result_var`, or `payload.output.<primaryKey>` — the primary value also lands
there. `pick` returns `CANCELLED` when the dialog is dismissed; nothing is fabricated.

```json
{ "type": "button", "text": "Today",
  "actions": [{ "url": "date://now?format=yyyy-MM-dd&out=user.date" }] }
```

## Blocks

`date_input` renders a label and the current value, and its tap dispatches
`date://pick` with the block's `variable` as `out`:

```json
{ "type": "custom", "custom_type": "date_input",
  "custom_props": { "variable": "chama.contrib_date", "label": "Contribution date",
                    "mode": "date", "min_date": "2024-01-01" } }
```

`search_input` is a text field with a clear button and an IME search action:

```json
{ "type": "custom", "custom_type": "search_input",
  "custom_props": { "variable": "chama.member_search", "placeholder": "Find a member",
                    "debounce_ms": 250,
                    "on_search": { "url": "div-action://set_variable?name=chama.page&value=1" },
                    "on_clear":  { "url": "div-action://set_variable?name=chama.member_search&value=" } } }
```

Both write the value to `variable` (a real variable name, never an `@{…}` expression) and
run their action list on change/search/clear. `on_change` on `date_input` fires after a
pick. The browser preview renders both blocks; `date://pick` reports `UNAVAILABLE` there
because the dialog is native.

## Tests

- `apps/android/src/test/java/com/example/DateOpsTest.kt` — arithmetic, parsing and
  clamping on plain JVM.
- `apps/dev-server/client/src/android-runtime/renderModel.test.ts` — block props and
  validation.
- `apps/dev-server/client/src/android-runtime/expression.test.ts` — the DivKit 33 date
  functions (`parseUnixTime`, `getMonth`, `setMonth`, …) the cards use inside `@{…}`.
