import { evalExpr, resolveJsonExpressions } from './expression.ts'
import { display, toInteger, toNumber, truthy, type DivValue, type DivVars, type RowContext } from './values.ts'

/**
 * Action semantics of `DivKitMultiplatform.dispatchAllActions`.
 *
 * Actions run in order and each one sees the variables the previous one wrote,
 * so an action may reference a value it just produced. The render model keeps
 * the raw action plus its row context; evaluation happens at dispatch time,
 * exactly like the device.
 */

export interface RenderAction {
  node: Record<string, unknown>
  row: RowContext
}

export interface ActionHost {
  /** Current variables; re-read after every URL dispatch, like `EngineStateBridge.state`. */
  getVariables(): DivVars
  setVariable(name: string, value: DivValue): void
  /** Resolve a URL against the engine. Awaited so later actions see its writes. */
  dispatchUrl(url: string, payload: unknown): Promise<void> | void
}

const ARRAY_ACTION_TYPES = new Set([
  'array_insert_value',
  'array_remove_value',
  'array_set_value',
  'array_delete_value',
])

/**
 * Kotlin `flattenAction`: DivKit's typed form wraps the action
 * (`{log_id, typed: {type: 'set_variable', variable_name, value}}`). DivKit runs that shape
 * itself on a real node, but a block prop (`dismiss`, `on_change`, `primary`) is dispatched by
 * this chain, which reads `type`/`url` at the top level — the wrapper made a typed action inert.
 */
export function flattenAction(action: Record<string, unknown>): Record<string, unknown> {
  const typed = action.typed
  if (!typed || typeof typed !== 'object' || Array.isArray(typed)) return action
  const inner = typed as Record<string, unknown>
  return action.log_id === undefined ? inner : { ...inner, log_id: action.log_id }
}

/** Kotlin `extractActions`: `action` first, then `actions`. */
export function extractActions(node: Record<string, unknown>): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = []
  const single = node.action
  if (single && typeof single === 'object' && !Array.isArray(single)) {
    out.push(flattenAction(single as Record<string, unknown>))
  }
  const list = node.actions
  if (Array.isArray(list)) {
    for (const item of list) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        out.push(flattenAction(item as Record<string, unknown>))
      }
    }
  }
  return out
}

export function toRenderActions(node: Record<string, unknown>, row: RowContext): RenderAction[] {
  return extractActions(node).map((action) => ({ node: action, row }))
}

/** Kotlin `variableValueFromAction`. */
export function variableValueFromAction(
  raw: unknown,
  vars: DivVars,
  row: RowContext,
): DivValue {
  if (Array.isArray(raw)) return raw.map((item) => actionArrayValue(item, vars, row))

  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    const type = typeof obj.type === 'string' ? obj.type : 'string'
    const value = obj.value
    // Kotlin reads the value through `jsonPrimitive.contentOrNull`, so an object
    // or array here is "no text", not its JSON form.
    const rawText =
      typeof value === 'string'
        ? value
        : typeof value === 'number' || typeof value === 'boolean'
          ? String(value)
          : ''
    const text = () => evalExpr(rawText, vars, row)
    switch (type) {
      case 'integer':
        return toInteger(text())
      case 'number':
        return toNumber(text())
      case 'boolean':
        return text().toLowerCase() === 'true'
      case 'array':
        return Array.isArray(value) ? value.map((item) => actionArrayValue(item, vars, row)) : []
      default:
        return text()
    }
  }

  if (typeof raw === 'string') return evalExpr(raw, vars, row)
  if (typeof raw === 'boolean') return raw
  if (typeof raw === 'number') return raw
  if (raw === null || raw === undefined) return ''
  return display(raw)
}

function actionArrayValue(element: unknown, vars: DivVars, row: RowContext): DivValue {
  if (typeof element === 'string') return evalExpr(element, vars, row)
  if (typeof element === 'number' || typeof element === 'boolean') return element
  if (Array.isArray(element)) return element.map((item) => actionArrayValue(item, vars, row))
  // Kotlin `divValueFromJson` turns a plain object into its JSON text.
  if (element && typeof element === 'object') return JSON.stringify(element)
  return ''
}

/** Kotlin `applyArrayAction`. */
export function applyArrayAction(
  type: string,
  action: Record<string, unknown>,
  currentValue: DivValue,
  vars: DivVars,
  row: RowContext,
): DivValue[] {
  const values: DivValue[] = Array.isArray(currentValue) ? [...currentValue] : []
  const index = () => {
    const raw = action.index
    if (raw === undefined || raw === null) return undefined
    const resolved = typeof raw === 'string' ? evalExpr(raw, vars, row) : display(raw)
    const parsed = Number(resolved)
    return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined
  }

  switch (type) {
    case 'array_insert_value': {
      const item = variableValueFromAction(action.value, vars, row)
      if (action.position === 'start') values.unshift(item)
      else values.push(item)
      return values
    }
    case 'array_remove_value': {
      const target = display(variableValueFromAction(action.value, vars, row))
      return values.filter((value) => display(value) !== target)
    }
    case 'array_set_value': {
      const position = index()
      if (position === undefined || position < 0) return values
      const item = variableValueFromAction(action.value, vars, row)
      while (values.length <= position) values.push('')
      values[position] = item
      return values
    }
    case 'array_delete_value': {
      const position = index()
      if (position !== undefined && position >= 0 && position < values.length) values.splice(position, 1)
      return values
    }
    default:
      return values
  }
}

/**
 * Runs a list of actions the way the device does: `set_variable` and the array
 * ops fold locally, every other action with a `url` goes to the host.
 */
export async function runActions(actions: RenderAction[], host: ActionHost): Promise<void> {
  let current = { ...host.getVariables() }

  for (const { node, row } of actions) {
    // DivKit skips an action whose `is_enabled` resolves false, whatever its kind
    // (`DivActionPerformer` answers before any handler runs), so the preview skips it here or a
    // guarded form saves in the browser and not on the device.
    if (node.is_enabled !== undefined && !actionTruthy(resolveJsonExpressions(node.is_enabled, current, row))) {
      continue
    }
    const type = typeof node.type === 'string' ? node.type : null
    const name = typeof node.variable_name === 'string' ? node.variable_name : null

    if (type === 'set_variable' && name) {
      const value = variableValueFromAction(node.value, current, row)
      current = { ...current, [name]: value }
      host.setVariable(name, value)
      continue
    }

    if (type && ARRAY_ACTION_TYPES.has(type) && name) {
      const updated = applyArrayAction(type, node, current[name] ?? null, current, row)
      current = { ...current, [name]: updated }
      host.setVariable(name, updated)
      continue
    }

    const rawUrl = typeof node.url === 'string' ? node.url : null
    if (!rawUrl) continue
    const url = evalExpr(rawUrl, current, row)
    const resolved = node.payload === undefined ? undefined : resolveJsonExpressions(node.payload, current, row)
    // `when` is the payload-level guard the engine honours at dispatch time. It is resolved
    // here, with the chain's live variables, so it can depend on what the previous action wrote.
    const gated = gateActionPayload(resolved)
    if (!gated.run) continue
    await host.dispatchUrl(url, gated.payload)
    current = { ...host.getVariables() }
  }
}

/**
 * Kotlin `ActionGuard.gate`: a payload `when` decides whether the action runs.
 *
 * DivKit evaluates `is_enabled` before the host handler, so an action guarded on a value an
 * earlier action in the same chain produces is dropped before the engine sees it. `when` rides
 * in the payload, which is resolved at dispatch time, and is stripped before the op runs.
 */
export function gateActionPayload(payload: unknown): { payload: unknown; run: boolean } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { payload, run: true }
  const body = payload as Record<string, unknown>
  if (!('when' in body)) return { payload, run: true }
  const { when: guard, ...rest } = body
  return { payload: rest, run: actionTruthy(guard) }
}

/** Kotlin `variableValueFromAction` treats `"TRUE "` differently: it compares the text. */
export function actionTruthy(value: unknown): boolean {
  return truthy(value)
}
