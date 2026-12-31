import { describe, expect, it } from 'vitest'
import {
  applyArrayAction,
  display,
  evalExpr,
  evaluateExpression,
  formatNumber,
  parseRows,
  resolveJsonExpressions,
  runActions,
  seedVariables,
  variableValueFromAction,
  type DivVars,
  type RenderAction,
} from '@apex/pos-ui/android-runtime'

const vars = (entries: Record<string, unknown> = {}): DivVars => entries as DivVars

describe('expression parser (DivKitExpression.kt port)', () => {
  it('evaluates arithmetic with number coercion', () => {
    expect(evaluateExpression('1 + 2 * 3', vars(), {})).toBe(7)
    expect(evaluateExpression("'4' + 1", vars(), {})).toBe('41')
    expect(evaluateExpression('7 / 2', vars(), {})).toBe(3.5)
    expect(evaluateExpression('7 % 4', vars(), {})).toBe(3)
  })

  it('evaluates ternaries and comparisons', () => {
    expect(evaluateExpression("user.state == 'idle' ? 'Ready' : 'Busy'", vars({ 'user.state': 'idle' }), {})).toBe('Ready')
    expect(evaluateExpression('user.qty >= 3', vars({ 'user.qty': 2 }), {})).toBe(false)
    expect(evaluateExpression("'10' > 9", vars(), {})).toBe(true)
  })

  it('binds a ternary to one branch of a concatenation', () => {
    const one = "toInteger(owner.cart_items) == 1 ? 'item • ' + owner.pay_method : 'items • ' + owner.pay_method"
    expect(evaluateExpression(one, vars({ 'owner.cart_items': 2, 'owner.pay_method': 'M-Pesa' }), {})).toBe('items • M-Pesa')
    expect(evaluateExpression(one, vars({ 'owner.cart_items': 1, 'owner.pay_method': 'Cash' }), {})).toBe('item • Cash')
  })

  it('treats "0" and "false" as falsy, and empty strings as falsy', () => {
    expect(evaluateExpression("user.flag ? 'y' : 'n'", vars({ 'user.flag': '0' }), {})).toBe('n')
    expect(evaluateExpression("user.flag ? 'y' : 'n'", vars({ 'user.flag': 'false' }), {})).toBe('n')
    expect(evaluateExpression("user.flag ? 'y' : 'n'", vars({ 'user.flag': '' }), {})).toBe('n')
    expect(evaluateExpression("user.flag ? 'y' : 'n'", vars({ 'user.flag': 'FALSE' }), {})).toBe('n')
  })

  it('implements the helper functions the cards use', () => {
    const v = vars({ 'user.qr_chunks': ['a', 'b'], 'user.qr_index': 1 })
    expect(evaluateExpression("getArrayOptString(user.qr_chunks, user.qr_index, '')", v, {})).toBe('b')
    expect(evaluateExpression("getArrayOptString(user.qr_chunks, 9, 'none')", v, {})).toBe('none')
    expect(evaluateExpression('getArrayString(user.qr_chunks, 0)', v, {})).toBe('a')
    expect(evaluateExpression('toInteger(user.qr_index) + 1', v, {})).toBe(2)
    expect(evaluateExpression('len(user.qr_chunks)', v, {})).toBe(2)
    expect(evaluateExpression("coalesce('', user.qr_index, 'x')", v, {})).toBe(1)
    expect(evaluateExpression('sum(1, 2, 3)', v, {})).toBe(6)
    expect(evaluateExpression('max(2, 9) + min(1, 5)', v, {})).toBe(10)
    const ledger = vars({ 'user.ledger': '[{"sku":"LAT-01"}]' })
    expect(evaluateExpression('contains(user.ledger, item.needle)', ledger, { needle: 'LAT-01' })).toBe(true)
    expect(evaluateExpression('contains(user.ledger, item.needle)', ledger, { needle: 'LAT-99' })).toBe(false)
  })

  it('returns an empty string for an unknown function, never an error', () => {
    expect(evaluateExpression('notAFunction(1, 2)', vars(), {})).toBe('')
  })

  it('resolves item.* from the row context', () => {
    expect(evaluateExpression("item.name + ' x' + item.qty", vars(), { name: 'Water', qty: 2 })).toBe('Water x2')
    expect(evaluateExpression('user.item.sku', vars(), { sku: 'P1' })).toBe('P1')
  })
})

describe('display + formatting', () => {
  it('formats numbers like BigDecimal.stripTrailingZeros', () => {
    expect(formatNumber(3)).toBe('3')
    expect(formatNumber(3.5)).toBe('3.5')
    expect(formatNumber(1e21)).toBe('1000000000000000000000')
    expect(formatNumber(1.5e-7)).toBe('0.00000015')
    expect(formatNumber(Number.NaN)).toBe('')
  })

  it('joins arrays and renders booleans as text', () => {
    expect(display(['a', 1, true])).toBe('a,1,true')
    expect(display(null)).toBe('')
  })
})

describe('@{...} interpolation', () => {
  it('leaves strings without an expression untouched', () => {
    expect(evalExpr('Plain', vars(), {})).toBe('Plain')
  })

  it('substitutes every expression in a larger string', () => {
    expect(evalExpr('@{user.a} + @{user.b}', vars({ 'user.a': 1, 'user.b': 2 }), {})).toBe('1 + 2')
  })

  it('renders a trailing operator the way the device does', () => {
    // Kotlin's parser treats a missing operand as "" -> 0, so this is "1", not an error.
    expect(evalExpr('@{1 +}', vars(), {})).toBe('1')
  })

  it('contains a parser error instead of throwing into the renderer', () => {
    // A deliberate divergence: Android would rethrow here and crash the card. The
    // preview degrades to an empty label so an author can see the rest of the screen.
    expect(evalExpr('@{((1)}', vars(), {})).toBe('')
  })
})

describe('resolveJsonExpressions', () => {
  it('keeps an array-producing expression as an array', () => {
    expect(resolveJsonExpressions('@{user.list}', vars({ 'user.list': ['a', 'b'] }), {})).toEqual(['a', 'b'])
    expect(resolveJsonExpressions("@{getArrayOptString(user.list, 0, '')}", vars({ 'user.list': ['x'] }), {})).toBe('x')
  })

  it('coerces only short numeric literals and keeps long identifiers as text', () => {
    expect(resolveJsonExpressions('@{user.n}', vars({ 'user.n': '42' }), {})).toBe(42)
    const safety = '904180047004428890268432910740436964069817656664439910064225'
    expect(resolveJsonExpressions('@{user.n}', vars({ 'user.n': safety }), {})).toBe(safety)
    expect(resolveJsonExpressions('@{user.b}', vars({ 'user.b': 'true' }), {})).toBe(true)
  })

  it('resolves nested payload objects', () => {
    const payload = resolveJsonExpressions(
      { options: { code: '@{user.code}', count: '@{user.count}' } },
      vars({ 'user.code': 'APEX', 'user.count': 3 }),
      {},
    )
    expect(payload).toEqual({ options: { code: 'APEX', count: 3 } })
  })
})

describe('typed action values', () => {
  it('reads the {type, value} form', () => {
    expect(variableValueFromAction({ type: 'integer', value: '5' }, vars(), {})).toBe(5)
    expect(variableValueFromAction({ type: 'boolean', value: 'TRUE' }, vars(), {})).toBe(true)
    expect(variableValueFromAction({ type: 'array', value: ['a', 2] }, vars(), {})).toEqual(['a', 2])
    expect(variableValueFromAction({ type: 'string', value: 'hi @{user.x}' }, vars({ 'user.x': 'there' }), {})).toBe('hi there')
  })

  it('reads primitives and arrays', () => {
    expect(variableValueFromAction('@{user.x}', vars({ 'user.x': 'v' }), {})).toBe('v')
    expect(variableValueFromAction(7, vars(), {})).toBe(7)
    // Kotlin `divValueFromJson(JsonObject)` keeps an object cell as its JSON text.
    expect(variableValueFromAction(['a', { type: 'integer', value: '2' }], vars(), {})).toEqual([
      'a',
      '{"type":"integer","value":"2"}',
    ])
  })
})

describe('array actions', () => {
  it('inserts at the end and at the start', () => {
    expect(applyArrayAction('array_insert_value', { value: 'c' }, ['a', 'b'], vars(), {})).toEqual(['a', 'b', 'c'])
    expect(
      applyArrayAction('array_insert_value', { value: 'c', position: 'start' }, ['a', 'b'], vars(), {}),
    ).toEqual(['c', 'a', 'b'])
  })

  it('sets by evaluated index and pads short arrays', () => {
    const v = vars({ 'user.i': 2 })
    expect(applyArrayAction('array_set_value', { index: '@{user.i}', value: 'z' }, ['a'], v, {})).toEqual(['a', '', 'z'])
  })

  it('deletes by index and removes by value', () => {
    expect(applyArrayAction('array_delete_value', { index: 1 }, ['a', 'b', 'c'], vars(), {})).toEqual(['a', 'c'])
    expect(applyArrayAction('array_remove_value', { value: 'b' }, ['a', 'b', 'b'], vars(), {})).toEqual(['a'])
  })
})

describe('runActions', () => {
  it('folds variables in order so a later action sees an earlier write', async () => {
    const state: DivVars = { 'user.total': 1 }
    const seen: string[] = []
    const actions: RenderAction[] = [
      { node: { type: 'set_variable', variable_name: 'user.total', value: { type: 'integer', value: '5' } }, row: {} },
      { node: { type: 'array_insert_value', variable_name: 'user.ids', value: '@{user.total}' }, row: {} },
      { node: { url: 'tools://files/list', payload: { options: { prefix: '@{user.ids}' } } }, row: {} },
    ]
    await runActions(actions, {
      getVariables: () => state,
      setVariable: (name, value) => {
        state[name] = value
        seen.push(`${name}=${display(value)}`)
      },
      dispatchUrl: (url, payload) => {
        seen.push(`${url} ${JSON.stringify(payload)}`)
      },
    })
    expect(state['user.total']).toBe(5)
    expect(state['user.ids']).toEqual(['5'])
    expect(seen).toEqual([
      'user.total=5',
      'user.ids=5',
      // A whole-expression payload keeps the expression's type: `user.ids` is an array.
      'tools://files/list {"options":{"prefix":["5"]}}',
    ])
  })
})

describe('payload when guard', () => {
  const actions = (when: string): RenderAction[] => [
    { node: { url: 'local-db://op/db.count', payload: { collection: 'orders', when } }, row: {} },
  ]

  it('skips a guarded action whose when is false, and strips the key when it runs', async () => {
    const seen: unknown[] = []
    const host = (state: DivVars) => ({
      getVariables: () => state,
      setVariable: () => {},
      dispatchUrl: (url: string, payload: unknown) => {
        seen.push({ url, payload })
      },
    })

    await runActions(actions('@{user.ready}'), host({ 'user.ready': false }))
    expect(seen).toEqual([])

    await runActions(actions('@{user.ready}'), host({ 'user.ready': true }))
    expect(seen).toEqual([{ url: 'local-db://op/db.count', payload: { collection: 'orders' } }])
  })

  it('sees a value the previous action in the same chain wrote', async () => {
    const state: DivVars = { 'user.found': false }
    const seen: string[] = []
    await runActions(
      [
        { node: { type: 'set_variable', variable_name: 'user.found', value: { type: 'boolean', value: true } }, row: {} },
        { node: { url: 'local-db://op/db.append_child', payload: { when: '@{user.found}' } }, row: {} },
      ],
      {
        getVariables: () => state,
        setVariable: (name, value) => {
          state[name] = value
        },
        dispatchUrl: (url) => {
          seen.push(url)
        },
      },
    )
    expect(seen).toEqual(['local-db://op/db.append_child'])
  })
})

describe('seedVariables', () => {
  it('coerces declared types and never overwrites a live value', () => {
    const card = {
      card: {
        variables: [
          { name: 'user.count', type: 'integer', value: '3' },
          { name: 'user.flag', type: 'boolean', value: true },
          { name: 'user.list', type: 'array', value: ['a'] },
          { name: 'user.title', type: 'string', value: 'Hi' },
        ],
      },
    }
    const seeded = seedVariables(card, { 'user.title': 'live' })
    expect(seeded).toEqual({
      'user.count': 3,
      'user.flag': true,
      'user.list': ['a'],
      'user.title': 'live',
    })
  })
})

describe('parseRows', () => {
  it('parses a JSON string array and keeps object cells as JSON text', () => {
    expect(parseRows('[{"name":"Water","qty":2,"meta":{"a":1}}]')).toEqual([
      { name: 'Water', qty: '2', meta: '{"a":1}' },
    ])
    expect(parseRows('not json')).toEqual([])
    expect(parseRows([{ name: 'Coffee' }])).toEqual([{ name: 'Coffee' }])
  })
})

describe('expression edge cases match the device', () => {
  it('is case-insensitive for function names', () => {
    expect(evaluateExpression('TOINTEGER(1.9)', vars(), {})).toBe(1)
  })

  it('handles escaped strings', () => {
    expect(evaluateExpression("'a\\nb'", vars(), {})).toBe('a\nb')
  })
})

describe('dict variable paths', () => {
  it('resolves `owner.cart.id` against the `owner.cart` dict variable', () => {
    expect(evaluateExpression('owner.cart.id', vars({ 'owner.cart': { id: 'cart_7' } }), {})).toBe('cart_7')
    expect(evaluateExpression('user.customer.tier', vars({ 'user.customer': { tier: 'gold' } }), {})).toBe('gold')
  })

  it('resolves `item.address.city` against a row object', () => {
    expect(evaluateExpression('item.address.city', vars(), { address: { city: 'Leeds' } })).toBe('Leeds')
  })
})


describe('DivKit 33 date functions', () => {
  const local = (y: number, m: number, d: number, h = 0, mi = 0, sec = 0) =>
    new Date(y, m - 1, d, h, mi, sec).getTime()

  it('parses and formats in UTC and local time', () => {
    const millis = evaluateExpression("parseUnixTime('2024-03-09 12:30:00')", vars(), {}) as number
    expect(millis).toBe(Date.UTC(2024, 2, 9, 12, 30, 0))
    expect(evaluateExpression("formatDateAsUTC(parseUnixTime('2024-03-09 12:30:00'), 'yyyy-MM-dd HH:mm:ss')", vars(), {})).toBe(
      '2024-03-09 12:30:00',
    )
    expect(evaluateExpression("formatDateAsUTC(parseUnixTime('2024-03-09 12:30:00'), 'yyyy-MM-dd')", vars(), {})).toBe('2024-03-09')
  })

  it('reads local components and the ISO day of week', () => {
    const millis = local(2024, 3, 9, 12, 30, 5)
    expect(evaluateExpression('getYear(t)', vars({ t: millis }), {})).toBe(2024)
    expect(evaluateExpression('getMonth(t)', vars({ t: millis }), {})).toBe(3)
    expect(evaluateExpression('getDay(t)', vars({ t: millis }), {})).toBe(9)
    expect(evaluateExpression('getDayOfWeek(t)', vars({ t: millis }), {})).toBe(6)
    expect(evaluateExpression('getHours(t)', vars({ t: millis }), {})).toBe(12)
    expect(evaluateExpression('getMinutes(t)', vars({ t: millis }), {})).toBe(30)
    expect(evaluateExpression('getSeconds(t)', vars({ t: millis }), {})).toBe(5)
    expect(evaluateExpression('addMillis(t, 1500) - t', vars({ t: millis }), {})).toBe(1500)
  })

  it('clamps month and year arithmetic like ZonedDateTime', () => {
    const jan31 = local(2024, 1, 31, 10)
    expect(evaluateExpression("formatDate(setMonth(t, 2), 'yyyy-MM-dd')", vars({ t: jan31 }), {})).toBe('2024-02-29')
    expect(evaluateExpression("formatDate(setYear(t, 2023), 'yyyy-MM-dd')", vars({ t: jan31 }), {})).toBe('2023-01-31')
    const leap = local(2024, 2, 29, 10)
    expect(evaluateExpression("formatDate(setYear(t, 2023), 'yyyy-MM-dd')", vars({ t: leap }), {})).toBe('2023-02-28')
    expect(evaluateExpression("formatDate(setDay(t, 15), 'yyyy-MM-dd')", vars({ t: jan31 }), {})).toBe('2024-01-15')
  })
})
