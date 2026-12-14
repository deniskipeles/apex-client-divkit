/**
 * `date://` for the browser preview — a port of `engine/date/DateOps.kt`.
 *
 * Same operations, same outputs, same accepted input formats. `pick` is native-only, so the
 * preview reports `UNAVAILABLE` instead of inventing a value.
 */

export interface DateResult {
  status: string
  outputs: Record<string, unknown>
  ok: boolean
}

const DEFAULT_FORMAT: Record<string, string> = {
  date: 'yyyy-MM-dd',
  time: 'HH:mm',
  datetime: 'yyyy-MM-dd HH:mm',
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatAt(date: Date, pattern: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const tokens: Record<string, string> = {
    yyyy: String(date.getFullYear()),
    MMMM: months[date.getMonth()],
    MMM: months[date.getMonth()],
    MM: pad(date.getMonth() + 1),
    dd: pad(date.getDate()),
    HH: pad(date.getHours()),
    mm: pad(date.getMinutes()),
    ss: pad(date.getSeconds()),
  }
  return pattern.replace(/yyyy|MMMM|MMM|MM|dd|HH|mm|ss/g, (token) => tokens[token] ?? token)
}

/** Epoch millis, ISO date/time, `yyyy-MM-dd`, or `HH:mm` (today). */
export function parseDateValue(value: string, inputFormat?: string): number | null {
  const text = value.trim()
  if (!text) return null
  if (/^-?\d+$/.test(text)) return Number(text)
  const patterns = [
    inputFormat,
    'yyyy-MM-dd HH:mm:ss',
    'yyyy-MM-dd HH:mm',
    'yyyy-MM-dd',
    'HH:mm',
  ].filter((pattern): pattern is string => Boolean(pattern))
  for (const pattern of patterns) {
    const regex = patternToRegex(pattern)
    const match = regex.exec(text)
    if (!match) continue
    const date = new Date(
      Number(match[1] ?? 1970),
      Number(match[2] ?? 1) - 1,
      Number(match[3] ?? 1),
      Number(match[4] ?? 0),
      Number(match[5] ?? 0),
      Number(match[6] ?? 0),
    )
    if (!Number.isNaN(date.getTime())) return date.getTime()
  }
  const iso = Date.parse(text)
  return Number.isNaN(iso) ? null : iso
}

function patternToRegex(pattern: string): RegExp {
  let out = '^'
  for (const part of pattern.split(/(yyyy|MM|dd|HH|mm|ss)/)) {
    if (part === 'yyyy') out += '(\\d{4})'
    else if (part === 'MM') out += '(\\d{2})'
    else if (part === 'dd') out += '(\\d{2})'
    else if (part === 'HH') out += '(\\d{2})'
    else if (part === 'mm') out += '(\\d{2})'
    else if (part === 'ss') out += '(\\d{2})'
    else out += part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`${out}$`)
}

export function defaultDateFormat(mode: string): string {
  return DEFAULT_FORMAT[mode.toLowerCase()] ?? DEFAULT_FORMAT.date
}

export function runDateOperation(
  operation: string,
  options: Record<string, string>,
  now: number = Date.now(),
): DateResult {
  const op = operation.toLowerCase()
  const ok = (outputs: Record<string, unknown>): DateResult => ({ status: 'SUCCESS', outputs, ok: true })

  switch (op) {
    case 'now': {
      const at = new Date(now)
      return ok({
        date: formatAt(at, options.format ?? DEFAULT_FORMAT.date),
        iso: at.toISOString(),
        epoch_ms: now,
        year: at.getFullYear(),
        month: at.getMonth() + 1,
        day: at.getDate(),
        day_of_week: at.getDay() === 0 ? 7 : at.getDay(),
        status: 'SUCCESS',
      })
    }
    case 'parse': {
      const millis = parseDateValue(options.value ?? '', options.input_format)
      if (millis === null) {
        return {
          status: 'INVALID',
          ok: false,
          outputs: { valid: false, status: 'INVALID', error: `cannot parse date: ${options.value ?? ''}` },
        }
      }
      const at = new Date(millis)
      return ok({
        epoch_ms: millis,
        iso: at.toISOString(),
        valid: true,
        year: at.getFullYear(),
        month: at.getMonth() + 1,
        day: at.getDate(),
        status: 'SUCCESS',
      })
    }
    case 'format': {
      const millis = parseDateValue(options.value ?? '', options.input_format) ?? now
      return ok({ date: formatAt(new Date(millis), options.format ?? DEFAULT_FORMAT.date), epoch_ms: millis, status: 'SUCCESS' })
    }
    case 'add': {
      const millis = parseDateValue(options.value ?? '', options.input_format) ?? now
      const at = new Date(millis)
      const year = at.getFullYear() + Number(options.years ?? 0)
      const month = at.getMonth() + Number(options.months ?? 0)
      // Calendar months clamp (31 Jan + 1 month = 29/28 Feb), like `ZonedDateTime.plusMonths`.
      const lastDay = new Date(year, month + 1, 0).getDate()
      at.setFullYear(year, month, Math.min(at.getDate(), lastDay))
      at.setDate(at.getDate() + Number(options.days ?? 0))
      at.setHours(at.getHours() + Number(options.hours ?? 0))
      at.setMinutes(at.getMinutes() + Number(options.minutes ?? 0))
      const timed = options.hours !== undefined || options.minutes !== undefined
      return ok({
        date: formatAt(at, options.format ?? (timed ? DEFAULT_FORMAT.datetime : DEFAULT_FORMAT.date)),
        iso: at.toISOString(),
        epoch_ms: at.getTime(),
        status: 'SUCCESS',
      })
    }
    case 'diff': {
      const from = parseDateValue(options.from ?? '') ?? now
      const to = parseDateValue(options.to ?? '') ?? now
      const delta = to - from
      const unit = (options.unit ?? 'days').toLowerCase()
      const divisor = unit === 'seconds' ? 1000 : unit === 'minutes' ? 60_000 : unit === 'hours' ? 3_600_000 : 86_400_000
      return ok({ diff: delta / divisor, days: Math.trunc(delta / 86_400_000), is_past: to < from, status: 'SUCCESS' })
    }
    case 'compare': {
      const a = parseDateValue(options.a ?? '') ?? now
      const b = parseDateValue(options.b ?? '') ?? now
      const relation = a < b ? 'BEFORE' : a > b ? 'AFTER' : 'EQUAL'
      return ok({ relation, is_overdue: a < b, status: 'SUCCESS' })
    }
    case 'pick':
      return {
        status: 'UNAVAILABLE',
        ok: false,
        outputs: { status: 'UNAVAILABLE', error: 'the native date picker is device-only' },
      }
    default:
      return { status: 'FAILED', ok: false, outputs: { status: 'FAILED', error: `unknown date operation: ${operation}` } }
  }
}

/** The variable a `date://` action writes its primary result to, when it names one. */
export function dateTarget(options: Record<string, string>): string | undefined {
  return options.out ?? options.var ?? options.result_var
}

export function primaryDateOutput(operation: string): string {
  switch (operation.toLowerCase()) {
    case 'parse':
      return 'epoch_ms'
    case 'diff':
      return 'diff'
    case 'compare':
      return 'relation'
    default:
      return 'date'
  }
}
