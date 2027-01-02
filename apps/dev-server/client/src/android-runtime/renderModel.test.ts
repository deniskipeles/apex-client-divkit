import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'
import {
  buildCardModel,
  extractActions,
  findIcon,
  parseChart,
  runActions,
  seedVariables,
  stackStyle,
  validateCardDocument,
  type DivVars,
  type RenderNode,
} from '@apex/pos-ui/android-runtime'

const card = (div: Record<string, unknown>, variables: unknown[] = []) => ({
  card: { log_id: 'test', variables, states: [{ state_id: 0, div }] },
})

const collect = (node: RenderNode | null, out: RenderNode[] = []): RenderNode[] => {
  if (!node) return out
  out.push(node)
  if (node.kind === 'container' || node.kind === 'gallery' || node.kind === 'grid') {
    for (const child of node.children) collect(child, out)
  }
  if (node.kind === 'json_list') for (const row of node.rows) collect(row, out)
  if (node.kind === 'block' && 'body' in node.block) for (const child of node.block.body) collect(child, out)
  if (node.kind === 'nav') for (const page of node.pages) collect(page.node, out)
  if (node.kind === 'state') collect(node.child, out)
  return out
}

describe('render model: standard nodes', () => {
  it('resolves text, weight, colour and alignment', () => {
    const model = buildCardModel(
      card({
        type: 'text',
        text: 'Hi @{user.name}',
        font_size: 18,
        font_weight: 'semibold',
        text_color: '#123456',
        alignment_horizontal: 'center',
        max_lines: 2,
      }),
      { 'user.name': 'Ada' } as DivVars,
    )
    expect(model).toMatchObject({
      kind: 'text',
      text: 'Hi Ada',
      fontSize: 18,
      fontWeight: 'medium',
      color: '#123456',
      align: 'center',
      maxLines: 2,
    })
  })

  it('drops a node whose visibility expression is "gone"', () => {
    const model = buildCardModel(
      card({
        type: 'container',
        items: [
          { type: 'text', text: 'kept' },
          { type: 'text', text: 'hidden', visibility: '@{user.hide}' },
        ],
      }),
      { 'user.hide': 'gone' } as DivVars,
    )
    const texts = collect(model).filter((node) => node.kind === 'text')
    expect(texts).toHaveLength(1)
    expect(texts[0]).toMatchObject({ text: 'kept' })
  })

  it('renders nothing for an unknown type, like the device', () => {
    // A card whose root renders nothing has no model at all.
    expect(buildCardModel(card({ type: 'carousel_v2', items: [] }), {})).toBeNull()
    expect(buildCardModel(card({ type: 'custom', custom_type: 'sdui_numpad' }), {})).toBeNull()
    expect(buildCardModel(card({ type: 'custom', custom_type: 'sdui_signature' }), {})).toBeNull()
    expect(buildCardModel(card({ type: 'custom', custom_type: 'sdui_chart', custom_props: {} }), {})?.kind).toBe('chart')
    const nested = buildCardModel(
      card({ type: 'container', items: [{ type: 'custom', custom_type: 'sdui_numpad' }, { type: 'text', text: 'x' }] }),
      {},
    )
    expect(collect(nested).filter((node) => node.kind === 'nothing')).toHaveLength(1)
  })

  it('keeps container orientation, spacing and grid columns', () => {
    const row = buildCardModel(card({ type: 'container', orientation: 'horizontal', item_spacing: 12, items: [] }), {})
    expect(row).toMatchObject({ kind: 'container', layout: 'horizontal', spacing: 12 })
    const grid = buildCardModel(card({ type: 'grid', column_count: 9, items: [] }), {})
    expect(grid).toMatchObject({ kind: 'grid', columnCount: 4 })
  })

  it('binds an input to its variable and shows the live value', () => {
    const model = buildCardModel(
      card({ type: 'input', text_variable: 'user.qty', hint_text: 'Qty' }),
      { 'user.qty': 3 } as DivVars,
    )
    expect(model).toMatchObject({ kind: 'input', variable: 'user.qty', hint: 'Qty', value: '3' })
  })
})

describe('render model: json_list', () => {
  const listCard = card({
    type: 'json_list',
    data_var: 'user.rows',
    empty_text: 'No records',
    row_card: {
      type: 'container',
      items: [
        { type: 'text', text: '@{item.name}' },
        { type: 'button', text: 'Add', actions: [{ type: 'set_variable', variable_name: 'user.pick', value: '@{item.sku}' }] },
      ],
    },
  })

  it('expands one row per record and binds the row context', () => {
    const model = buildCardModel(listCard, {
      'user.rows': JSON.stringify([
        { name: 'Water', sku: 'P1' },
        { name: 'Coffee', sku: 'P2' },
      ]),
    } as DivVars)
    expect(model).toMatchObject({ kind: 'json_list', dataVar: 'user.rows' })
    if (model?.kind !== 'json_list') throw new Error('expected json_list')
    expect(model.rows).toHaveLength(2)
    expect(collect(model.rows[0]).find((node) => node.kind === 'text')).toMatchObject({ text: 'Water' })
    const button = collect(model.rows[1]).find((node) => node.kind === 'button')
    expect(button?.actions[0].node.value).toBe('@{item.sku}')
  })

  it('re-expands from the live variable, so a tool write is visible', () => {
    const before = buildCardModel(listCard, { 'user.rows': '[]' } as DivVars)
    if (before?.kind !== 'json_list') throw new Error('expected json_list')
    expect(before.rows).toHaveLength(0)

    const after = buildCardModel(listCard, { 'user.rows': JSON.stringify([{ name: 'Tea', sku: 'P3' }]) } as DivVars)
    if (after?.kind !== 'json_list') throw new Error('expected json_list')
    expect(collect(after.rows[0]).find((node) => node.kind === 'text')).toMatchObject({ text: 'Tea' })
  })
})

describe('render model: native blocks', () => {
  it('reads block props from custom_props', () => {
    const model = buildCardModel(
      card({
        type: 'segmented',
        custom_props: {
          active_value: '@{user.tab}',
          items: [
            { value: 'day', label: 'Day', actions: [{ url: 'nav://push?id=day' }] },
            { value: 'week', label: 'Week' },
          ],
        },
      }),
      { 'user.tab': 'day' } as DivVars,
    )
    expect(model).toMatchObject({ kind: 'block' })
    if (model?.kind !== 'block' || model.block.type !== 'segmented') throw new Error('expected segmented')
    expect(model.block.activeValue).toBe('day')
    expect(model.block.items.map((item) => item.label)).toEqual(['Day', 'Week'])
    expect(model.block.items[0].actions[0].node.url).toBe('nav://push?id=day')
  })

  it('exposes qr controls, scan chips and modal state', () => {
    const qr = buildCardModel(
      card({
        type: 'qr_controls',
        custom_props: { index: 2, count: 5, prev: { actions: [{ url: 'nav://pop' }] }, next: { actions: [{ url: 'nav://push?id=x' }] } },
      }),
      {},
    )
    expect(qr).toMatchObject({ kind: 'block' })
    if (qr?.kind !== 'block' || qr.block.type !== 'qr_controls') throw new Error('expected qr_controls')
    expect(qr.block).toMatchObject({ index: 2, count: 5 })
    expect(qr.block.next[0].node.url).toBe('nav://push?id=x')

    const chips = buildCardModel(
      card({ type: 'scan_chips', custom_props: { chunks_var: 'user.chunks', expected: 3 } }),
      { 'user.chunks': JSON.stringify([{ chunk: 'a' }, { chunk: 'b' }]) } as DivVars,
    )
    if (chips?.kind !== 'block' || chips.block.type !== 'scan_chips') throw new Error('expected scan_chips')
    expect(chips.block).toMatchObject({ chunks: ['a', 'b'], expected: 3 })

    const modal = buildCardModel(
      card({
        type: 'form_modal',
        custom_props: {
          visible: '@{user.open}',
          title: 'Expense',
          body: [{ type: 'text', text: 'Body' }],
          primary_label: 'Save',
          primary: { actions: [{ url: 'tools://files/write' }] },
        },
      }),
      { 'user.open': 'true' } as DivVars,
    )
    if (modal?.kind !== 'block' || modal.block.type !== 'form_modal') throw new Error('expected form_modal')
    expect(modal.block).toMatchObject({ visible: true, title: 'Expense', primaryLabel: 'Save' })
    expect(modal.block.body).toHaveLength(1)
  })

  it('only treats the literal "true" as visible, like Kotlin flag()', () => {
    const modal = buildCardModel(card({ type: 'bottom_sheet', custom_props: { visible: 'yes' } }), {})
    if (modal?.kind !== 'block' || modal.block.type !== 'bottom_sheet') throw new Error('expected bottom_sheet')
    expect(modal.block.visible).toBe(false)
  })

  it('a typed set_variable in a block prop is unwrapped for the action chain', () => {
    // DivKit runs `{log_id, typed: {type: 'set_variable', …}}` itself on a real node, but a
    // block's `dismiss` goes through our chain, which reads `type` at the top level: the
    // wrapper made Back / scrim / swipe on the Z-Report sheet close nothing.
    const typed = {
      log_id: 'close_z_sheet_dismiss',
      typed: { type: 'set_variable', variable_name: 'owner.show_z_sheet', value: { type: 'string', value: 'closed' } },
    }
    expect(extractActions({ actions: [typed] })).toEqual([
      { type: 'set_variable', variable_name: 'owner.show_z_sheet', value: { type: 'string', value: 'closed' }, log_id: 'close_z_sheet_dismiss' },
    ])
    // A plain action passes through untouched.
    const url = { log_id: 'x', url: 'div-action://set_variable?name=a&value=b' }
    expect(extractActions({ action: url })).toEqual([url])
  })
})

describe('chart', () => {
  it('aggregates repeated labels and applies qty to a price series', () => {
    const spec = parseChart(
      {
        type: 'custom',
        custom_type: 'sdui_chart',
        custom_props: {
          data_var: 'user.sales',
          label_field: 'sku',
          value_field: 'price',
          value_prefix: '$',
        },
      },
      {
        'user.sales': JSON.stringify([
          { sku: 'A', price: 10, qty: 2 },
          { sku: 'A', price: 5, qty: 1 },
          { sku: 'B', price: 4, qty: 1 },
        ]),
      } as DivVars,
    )
    expect(spec.points.map((point) => [point.label, point.value])).toEqual([
      ['A', 25],
      ['B', 4],
    ])
  })

  it('falls back to the six demo points when there is no data', () => {
    const spec = parseChart({ type: 'custom', custom_type: 'sdui_chart', custom_props: {} }, {})
    expect(spec.points).toHaveLength(6)
    expect(spec.points[0]).toMatchObject({ label: '09:00', value: 420 })
  })

  it('reads inline points when the variable is empty', () => {
    const spec = parseChart(
      {
        type: 'custom',
        custom_type: 'bar_chart',
        custom_props: { points: [{ label: 'x', value: 3 }] },
      },
      {},
    )
    expect(spec.points).toHaveLength(1)
    expect(spec.points[0].value).toBe(3)
  })
})

describe('icons', () => {
  it('resolves canonical names, aliases and Material ids', () => {
    for (const reference of ['icons://native/cart', 'icons://cart', 'cart', 'shopping_cart', 'ShoppingCart']) {
      expect(findIcon(reference)?.name).toBe('cart')
    }
    expect(findIcon('icons://native/not_an_icon')).toBeNull()
    expect(findIcon('https://example.com/x.png')).toBeNull()
  })
})

describe('validation', () => {
  it('fails a card the device would render blank (strict)', () => {
    const report = validateCardDocument(card({ type: 'unknown_thing' }), 'x.json')
    expect(report.errors.join('\n')).toContain('unknown node type')
    const custom = validateCardDocument(card({ type: 'custom', custom_type: 'sdui_signature' }), 'x.json')
    expect(custom.errors.join('\n')).toContain('not implemented by the Android renderer')
  })

  it('downgrades the same findings to warnings for a web-only workspace', () => {
    const report = validateCardDocument(card({ type: 'custom', custom_type: 'sdui_signature' }), 'x.json', { strict: false })
    expect(report.errors).toEqual([])
    expect(report.warnings.join('\n')).toContain('not implemented')
  })

  it('rejects an action scheme the device does not dispatch', () => {
    const report = validateCardDocument(
      card({ type: 'button', text: 'x', actions: [{ url: 'https://evil.example' }] }),
      'x.json',
    )
    expect(report.errors.join('\n')).toContain('not a scheme the device dispatches')
  })

  it('warns when an action writes an undeclared variable', () => {
    const report = validateCardDocument(
      card(
        {
          type: 'button',
          text: 'x',
          actions: [{ type: 'set_variable', variable_name: 'user.nope', value: '1' }],
        },
        [{ name: 'user.yes', type: 'string', value: '' }],
      ),
      'x.json',
    )
    expect(report.errors).toEqual([])
    expect(report.warnings.join('\n')).toContain('does not declare')
  })
})

describe('render model: normalized DivKit custom blocks', () => {
  it('renders a `button` after divkit-normalize moved its props into custom_props', () => {
    const model = buildCardModel(
      card({
        type: 'custom',
        custom_type: 'button',
        custom_props: { text: 'Checkout', background_color: '#2563EB', corner_radius: 12 },
        action: { url: 'nav://push?id=checkout' },
      }),
      {},
    )
    expect(model).toMatchObject({
      kind: 'button',
      text: 'Checkout',
      background: '#2563EB',
      radius: 12,
    })
    expect(model?.actions[0].node.url).toBe('nav://push?id=checkout')
  })

  it('renders `sdui_nav` footer tabs from custom_props', () => {
    const model = buildCardModel(
      card({
        type: 'custom',
        custom_type: 'sdui_nav',
        custom_props: {
          initial: 'pos',
          cards: [
            { id: 'pos', div: { type: 'text', text: 'Point of Sale' } },
            { id: 'inventory', div: { type: 'text', text: 'Inventory' } },
          ],
          tabs: [
            { id: 'pos', label: 'POS', icon: 'pos' },
            { id: 'inventory', label: 'Inventory', icon: 'stock' },
          ],
        },
      }),
      {},
    )
    expect(model?.kind).toBe('nav')
    if (model?.kind !== 'nav') throw new Error('expected nav')
    expect(model.initial).toBe('pos')
    expect(model.pages.map((page) => page.id)).toEqual(['pos', 'inventory'])
    expect(model.tabs.map((tab) => tab.label)).toEqual(['POS', 'Inventory'])
  })

  it('keeps json_list item spacing and row cards', () => {
    const model = buildCardModel(
      card({
        type: 'custom',
        custom_type: 'json_list',
        custom_props: {
          data_var: 'user.rows',
          item_spacing: 3,
          row_card: { type: 'text', text: '@{item.name}' },
        },
      }),
      { 'user.rows': [{ name: 'Tea' }] },
    )
    expect(model).toMatchObject({ kind: 'json_list', itemSpacing: 3 })
    if (model?.kind !== 'json_list') throw new Error('expected json_list')
    expect(model.rows[0]).toMatchObject({ kind: 'text', text: 'Tea' })
  })

  it('stacks an `overlap` container and keeps each child\'s own alignment', () => {
    const model = buildCardModel(
      card({
        type: 'container',
        orientation: 'overlap',
        items: [
          {
            type: 'container',
            orientation: 'horizontal',
            items: [{ type: 'text', text: 'page' }],
          },
          {
            type: 'container',
            width: { type: 'fixed', unit: 'dp', value: 200 },
            alignment_horizontal: 'right',
            alignment_vertical: 'bottom',
            items: [{ type: 'text', text: 'panel' }],
          },
        ],
      }),
      {},
    )
    expect(model?.kind).toBe('container')
    if (model?.kind !== 'container') throw new Error('expected a container')
    expect(model.layout).toBe('overlap')
    expect(model.children[1].box).toMatchObject({ selfHorizontal: 'end', selfVertical: 'end' })
  })

  it('draws an `icons://` reference as a glyph and every other source as a bitmap', () => {
    const icon = buildCardModel(card({ type: 'image', image_url: 'icons://native/cart' }), {})
    expect(icon).toMatchObject({ kind: 'image', bitmap: false })
    const photo = buildCardModel(
      card({
        type: 'image',
        image_url: 'https://cdn.example/tea.jpg',
        scale: 'crop',
        placeholder_color: '#E2E8F0',
      }),
      {},
    )
    expect(photo).toMatchObject({ kind: 'image', bitmap: true, scale: 'crop', placeholderColor: '#E2E8F0' })
  })

  it('reads the authored separator style', () => {
    const model = buildCardModel(
      card({ type: 'separator', delimiter_style: { color: '#334155', width: 2, orientation: 'vertical' } }),
      {},
    )
    expect(model).toMatchObject({ kind: 'separator', color: '#334155', thickness: 2, orientation: 'vertical' })
  })

  it('carries the nav bar chrome a card authors', () => {
    const model = buildCardModel(
      card({
        type: 'custom',
        custom_type: 'sdui_nav',
        custom_props: {
          initial: 'pos',
          cards: [{ id: 'pos', div: { type: 'text', text: 'Point of Sale' } }],
          tabs: [{ id: 'pos', label: 'POS', icon: 'pos' }],
          background_color: '#F8FAFC',
          tab_active_color: '#0F172A',
          tab_inactive_color: '#64748B',
          tab_indicator_color: '#E2E8F0',
          tab_bar_elevation: 0,
          tab_label_size: 11,
        },
      }),
      {},
    )
    expect(model).toMatchObject({
      kind: 'nav',
      surface: '#F8FAFC',
      activeColor: '#0F172A',
      inactiveColor: '#64748B',
      indicatorColor: '#E2E8F0',
      elevation: 0,
      labelSize: 11,
    })
  })

  it('honours `line_height` and `max_lines` on text', () => {
    const model = buildCardModel(card({ type: 'text', text: 'A long label', line_height: 22, max_lines: 2 }), {})
    expect(model).toMatchObject({ kind: 'text', lineHeight: 22, maxLines: 2 })
  })

  it('reads standard DivKit image tint and accessibility fields', () => {
    const model = buildCardModel(
      card({
        type: 'image',
        image_url: 'icons://native/cart',
        tint_color: '#0284C7',
        accessibility: { description: 'Cart' },
      }),
      {},
    )
    expect(model).toMatchObject({ kind: 'image', tint: '#0284C7', contentDescription: 'Cart' })
  })
})


describe('render model: owner-pos cards', () => {
  // The shipped card, not a fixture: the preview is how a workspace is authored, so the card the
  // handset renders and the card the browser renders have to come from the same document.
  const posCard = JSON.parse(
    readFileSync(
      new URL('../../public/workspaces/owner-pos/tools/owner_pos.json', import.meta.url),
      'utf8',
    ),
  ) as Record<string, unknown>

  const texts = (vars: DivVars): string[] =>
    collect(buildCardModel(posCard, seedVariables(posCard, vars)))
      .filter((node) => node.kind === 'text')
      .map((node) => (node as { text: string }).text)

  it('hides the banner while no code has been read', () => {
    const shown = texts({ 'owner.scan_state': 'idle' })
    expect(shown.some((text) => text.startsWith('Scanned:'))).toBe(false)
    expect(shown).not.toContain('Not in catalog')
  })

  it('shows the matched item with + Add', () => {
    const shown = texts({
      'owner.scan_state': 'found',
      'owner.scan_found': true,
      'owner.scan_name': 'Latte',
      'owner.scan_sku': 'LAT-01',
      'owner.scan_price': 4,
    })
    expect(shown).toContain('Scanned: Latte')
    expect(shown).toContain('+ Add')
  })

  it('names an unknown code instead of rendering nothing', () => {
    const shown = texts({
      'owner.scan_state': 'missing',
      'owner.scan_found': false,
      'owner.scanned_code': '6001234567890',
    })
    expect(shown).toContain('Not in catalog')
    expect(shown).toContain('6001234567890 — add it in Inventory')
    expect(shown).not.toContain('+ Add')
  })

  it('renders the settled totals in the Sales footer', () => {
    const salesCard = JSON.parse(
      readFileSync(
        new URL('../../public/workspaces/owner-pos/tools/owner_sales.json', import.meta.url),
        'utf8',
      ),
    ) as Record<string, unknown>
    const shown = collect(
      buildCardModel(
        salesCard,
        seedVariables(salesCard, {
          'owner.total_mpesa': 12.4,
          'owner.count_mpesa': 1,
          'owner.total_card': 7.2,
          'owner.total_cash': 0,
        }) as DivVars,
      ),
    )
      .filter((node) => node.kind === 'text')
      .map((node) => (node as { text: string }).text)
    expect(shown).toContain('SETTLED TOTALS')
    expect(shown).toContain('KES 12.4')
    expect(shown).toContain('KES 7.2')
    expect(shown).toContain('KES 0')
  })
})

describe('overlap stacking', () => {
  it('leaves a card overlay above the page it covers', () => {
    // A card mounts its modal layers as later children of an `overlap` root. CSS would paint a
    // positioned descendant (every input wrapper is `position: relative`) above a later
    // non-positioned sibling, which is how a card's search field drew on top of the panel it had
    // just opened; each stacked child therefore carries its own index as a z-index.
    expect(stackStyle(0).gridArea).toBe('stack')
    expect(stackStyle(1).zIndex).toBeGreaterThan(stackStyle(0).zIndex)
    expect(stackStyle(3).zIndex).toBeGreaterThan(stackStyle(2).zIndex)
  })

  it('keeps the page first and the modal layers after it', () => {
    const model = buildCardModel(
      card({
        type: 'container',
        orientation: 'overlap',
        items: [
          {
            type: 'container',
            items: [{ type: 'input', variable: 'q', placeholder: 'Search ref or member' }],
          },
          { type: 'container', items: [{ type: 'text', text: 'Record Ledger Entry' }] },
        ],
      }),
      seedVariables(
        card({
          type: 'container',
          orientation: 'overlap',
          items: [{ type: 'text', text: 'x' }],
        }),
        {},
      ),
    )
    expect(model?.kind).toBe('container')
    if (model?.kind !== 'container') return
    expect(model.layout).toBe('overlap')
    expect(model.children).toHaveLength(2)
    expect(model.children[1].kind).toBe('container')
  })
})

describe('render model: date_input / search_input blocks', () => {
  it('resolves the date block defaults and the configured format', () => {
    const model = buildCardModel(
      card({
        type: 'custom',
        custom_type: 'date_input',
        custom_props: { variable: 'chama.contrib_date', label: 'Contribution date' },
      }),
      {} as DivVars,
    )
    expect(model).toMatchObject({
      kind: 'date_input',
      variable: 'chama.contrib_date',
      mode: 'date',
      format: 'yyyy-MM-dd',
      placeholder: 'Select date',
      label: 'Contribution date',
    })
  })

  it('carries time/datetime modes, bounds and on_change actions', () => {
    const model = buildCardModel(
      card({
        type: 'custom',
        custom_type: 'date_input',
        custom_props: {
          variable: 'chama.at',
          mode: 'datetime',
          min_date: '2024-01-01',
          max_date: '2024-12-31',
          on_change: { url: 'div-action://set_variable?name=chama.dirty&value=true' },
        },
      }),
      {} as DivVars,
    )
    expect(model).toMatchObject({ kind: 'date_input', mode: 'datetime', format: 'yyyy-MM-dd HH:mm' })
    if (model?.kind !== 'date_input') throw new Error('expected date_input')
    expect(model.onChange).toHaveLength(1)
    expect(model.minDate).toBe('2024-01-01')
  })

  it('resolves the search block and its action list', () => {
    const model = buildCardModel(
      card({
        type: 'custom',
        custom_type: 'search_input',
        custom_props: {
          variable: 'chama.mem_search',
          debounce_ms: 250,
          on_search: [{ url: 'div-action://set_variable?name=chama.page&value=1' }],
        },
      }),
      {} as DivVars,
    )
    expect(model).toMatchObject({ kind: 'search_input', placeholder: 'Search...', debounceMs: 250 })
    if (model?.kind !== 'search_input') throw new Error('expected search_input')
    expect(model.onSearch).toHaveLength(1)
  })

  it('dispatches a block prop the kit wrapped as { actions: [...] }', async () => {
    // `searchInput`/`dateInput` always wrap their list, and the device's `actionListOf`
    // unwraps it. Left wrapped, the chain saw an object with no `type`/`url` and the
    // search box typed into a list that never refreshed.
    const model = buildCardModel(
      card({
        type: 'custom',
        custom_type: 'search_input',
        custom_props: {
          variable: 'user.route_search',
          debounce_ms: 300,
          on_search: {
            actions: [
              {
                log_id: 'routes_search_typed',
                url: 'local-db://op/db.query',
                payload: { filter: { label: { $contains: '@{user.route_search}' } } },
              },
            ],
          },
        },
      }),
      { 'user.route_search': 'town' } as DivVars,
    )
    if (model?.kind !== 'search_input') throw new Error('expected search_input')

    const variables: DivVars = { 'user.route_search': 'town' }
    const calls: Array<{ url: string; payload: unknown }> = []
    await runActions(model.onSearch, {
      getVariables: () => variables,
      setVariable: (name, value) => {
        variables[name] = value
      },
      dispatchUrl: (url, payload) => {
        calls.push({ url, payload })
      },
    })

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('local-db://op/db.query')
    expect((calls[0].payload as { filter: { label: { $contains: string } } }).filter.label.$contains).toBe('town')
  })

  it('validates the block contract', () => {
    const report = validateCardDocument(
      card({ type: 'custom', custom_type: 'date_input', custom_props: { variable: '@{user.date}' } }),
      'date.json',
    )
    expect(report.errors.join('\n')).toContain('is a variable name, not an expression')

    const missing = validateCardDocument(
      card({ type: 'custom', custom_type: 'search_input', custom_props: {} }),
      'search.json',
    )
    expect(missing.errors.join('\n')).toContain('needs a variable')
  })
})
