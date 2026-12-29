import {
  DivGallery,
  DivSolidBackground,
  DivText,
  NumberVariable,
  StringVariable,
  divCard,
  expression,
  matchParent,
  weighted,
  wrapContent,
} from '@divkitframework/jsonbuilder'
import { navPush } from '../../../core/kit/actions.ts'
import { container, headerBar, icon, kpiCard, listBlock, refreshAllActionSet, rowDayExpr, setVar, statusBadge } from './shared.ts'

const variables = [
  new StringVariable({ name: 'chama.group_name', value: 'Kilimani Builders Chama' }),
  new StringVariable({ name: 'chama.currency', value: 'KES' }),
  new NumberVariable({ name: 'chama.contribution_amount', value: 2000 }),
  new StringVariable({ name: 'chama.frequency', value: 'Monthly' }),
  new NumberVariable({ name: 'chama.default_interest_rate', value: 10 }),
  new StringVariable({ name: 'chama.rotation_rule', value: 'Fixed rotation by member number' }),
  new StringVariable({ name: 'chama.require_auth', value: 'off' }),
  new StringVariable({ name: 'chama.active_cycle_id', value: 'cyc_3' }),
  new StringVariable({ name: 'chama.active_cycle_label', value: 'Cycle 3 · Dec 2026' }),
  new StringVariable({ name: 'chama.status_banner', value: 'Chair Ledger · All balances derived from entries' }),
  new NumberVariable({ name: 'chama.cash_in', value: 0 }),
  new NumberVariable({ name: 'chama.cash_out', value: 0 }),
  new NumberVariable({ name: 'chama.cash_balance', value: 0 }),
  new NumberVariable({ name: 'chama.cycle_contributions', value: 0 }),
  new NumberVariable({ name: 'chama.cycle_paid_count', value: 0 }),
  new NumberVariable({ name: 'chama.loans_out_outstanding', value: 0 }),
  new NumberVariable({ name: 'chama.loans_in_outstanding', value: 0 }),
  new NumberVariable({ name: 'chama.active_members', value: 0 }),
  new NumberVariable({ name: 'chama.overdue_loans', value: 0 }),
  new NumberVariable({ name: 'chama.pending_cycles_count', value: 0 }),
  new StringVariable({ name: 'chama.defaulters_json', value: '[]' }),
  new NumberVariable({ name: 'chama.defaulters_count', value: 0 }),
  new StringVariable({ name: 'chama.recent_tx_json', value: '[]' }),
  new StringVariable({ name: 'user.engine_error', value: '' }),
]

const defaulterRow = container({
  orientation: 'horizontal',
  width: matchParent(),
  background: [new DivSolidBackground({ color: '#FFFFFF' })],
  border: { corner_radius: 12, stroke: { color: '#FDE68A', width: 1 } },
  paddings: { top: 10, bottom: 10, left: 12, right: 12 },
  content_alignment_vertical: 'center',
  items: [
    container({
      orientation: 'vertical',
      width: weighted(1),
      margins: { right: 8 },
      items: [
        new DivText({ text: expression('@{item.name}'), font_size: 13, font_weight: 'bold', text_color: '#0F172A', max_lines: 1 }),
        new DivText({ text: expression('@{item.member_no} • @{item.phone}'), font_size: 11, text_color: '#64748B', margins: { top: 2 }, max_lines: 1 }),
      ],
    }),
    statusBadge('BEHIND', '#FEF3C7', '#B45309'),
  ],
})

const recentTxRow = container({
  orientation: 'horizontal',
  width: matchParent(),
  background: [new DivSolidBackground({ color: '#FFFFFF' })],
  border: { corner_radius: 12, stroke: { color: '#E2E8F0', width: 1 } },
  paddings: { top: 10, bottom: 10, left: 12, right: 12 },
  content_alignment_vertical: 'center',
  items: [
    container({
      orientation: 'vertical',
      width: weighted(1),
      margins: { right: 8 },
      items: [
        new DivText({ text: expression('@{item.type} • @{item.party_name}'), font_size: 13, font_weight: 'bold', text_color: '#0F172A', max_lines: 1 }),
        new DivText({ text: expression(`@{${rowDayExpr('date')}} • Ref @{item.reference}`), font_size: 11, text_color: '#64748B', margins: { top: 2 }, max_lines: 1 }),
      ],
    }),
    new DivText({
      text: expression("@{(item.direction == 'in' ? '+' : '-') + chama.currency + ' ' + toString(item.amount)}"),
      font_size: 13,
      font_weight: 'bold',
      width: { type: 'wrap_content' },
      text_color: expression("@{item.status == 'reversed' ? '#94A3B8' : (item.direction == 'in' ? '#059669' : '#DC2626')}"),
    }),
  ],
})

// The label is `wrap_content`, which is what makes `content_alignment_horizontal: center`
// mean anything: DivKit aligns what is left over after the children are measured, and a text
// node that fills the row leaves none, so the shortcut's glyph and label sat at the left edge.
const quickShortcut = (label: string, iconName: string, actions: any[]) =>
  container({
    orientation: 'horizontal',
    width: weighted(1),
    height: { type: 'fixed', value: 42 },
    background: [new DivSolidBackground({ color: '#FFFFFF' })],
    border: { corner_radius: 10, stroke: { color: '#CBD5E1', width: 1 } },
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions,
    items: [
      icon(iconName, '#064E3B', 16, { right: 6 }),
      new DivText({
        text: label,
        font_size: 12,
        font_weight: 'bold',
        text_color: '#0F172A',
        max_lines: 1,
        width: wrapContent(),
      }),
    ],
  })

export const dashboardCard = divCard({}, {
  log_id: 'chama_dashboard_card',
  variables,
  states: [
    {
      state_id: 0,
      div: container({
        orientation: 'vertical',
        width: matchParent(),
        height: matchParent(),
        background: [new DivSolidBackground({ color: '#F8FAFC' })],
        items: [
          headerBar(
            expression('@{chama.group_name}'),
            expression('@{chama.status_banner}'),
            container({
              orientation: 'horizontal',
              width: { type: 'wrap_content' },
              items: [
                container({
                  width: { type: 'fixed', value: 36 },
                  height: { type: 'fixed', value: 36 },
                  background: [new DivSolidBackground({ color: '#047857' })],
                  border: { corner_radius: 10 },
                  content_alignment_horizontal: 'center',
                  content_alignment_vertical: 'center',
                  margins: { right: 6 },
                  actions: [navPush('chama_reports')],
                  items: [icon('bar_chart', '#FFFFFF', 18)],
                }),
                container({
                  width: { type: 'fixed', value: 36 },
                  height: { type: 'fixed', value: 36 },
                  background: [new DivSolidBackground({ color: '#047857' })],
                  border: { corner_radius: 10 },
                  content_alignment_horizontal: 'center',
                  content_alignment_vertical: 'center',
                  actions: [navPush('chama_settings')],
                  items: [icon('settings', '#FFFFFF', 18)],
                }),
              ],
            }),
          ),
          new DivGallery({
            orientation: 'vertical',
            width: matchParent(),
            height: weighted(1),
            paddings: { top: 12, bottom: 14, left: 12, right: 12 },
            items: [
              // Group Cash Hero
              container({
                orientation: 'vertical',
                width: matchParent(),
                background: [new DivSolidBackground({ color: '#0F172A' })],
                border: { corner_radius: 16 },
                paddings: { top: 16, bottom: 16, left: 16, right: 16 },
                margins: { bottom: 12 },
                items: [
                  new DivText({ text: 'GROUP CASH BALANCE (DERIVED)', font_size: 10, font_weight: 'bold', text_color: '#94A3B8' }),
                  new DivText({
                    text: expression('@{chama.currency} @{chama.cash_balance}'),
                    font_size: 28,
                    font_weight: 'bold',
                    text_color: expression("@{chama.cash_balance >= 0 ? '#34D399' : '#F87171'}"),
                    margins: { top: 4 },
                  }),
                  new DivText({
                    text: expression('In @{chama.currency} @{chama.cash_in}  •  Out @{chama.currency} @{chama.cash_out}  •  @{toInteger(chama.active_members)} active members'),
                    font_size: 11,
                    text_color: '#CBD5E1',
                    margins: { top: 6 },
                  }),
                ],
              }),
              // KPI Grid Row 1
              container({
                orientation: 'horizontal',
                width: matchParent(),
                margins: { bottom: 10 },
                items: [
                  kpiCard(
                    'THIS CYCLE',
                    expression('@{chama.currency} @{chama.cycle_contributions}'),
                    '#059669',
                    '#059669',
                    '#A7F3D0',
                  ),
                  container({ width: { type: 'fixed', value: 10 } }),
                  kpiCard(
                    'PENDING CYCLES',
                    expression('@{toInteger(chama.pending_cycles_count)} due'),
                    '#B45309',
                    '#B45309',
                    '#FDE68A',
                  ),
                ],
              }),
              // KPI Grid Row 2
              container({
                orientation: 'horizontal',
                width: matchParent(),
                margins: { bottom: 12 },
                items: [
                  kpiCard(
                    'LOANS OUT DUE',
                    expression('@{chama.currency} @{chama.loans_out_outstanding}'),
                    '#2563EB',
                    '#0F172A',
                  ),
                  container({ width: { type: 'fixed', value: 10 } }),
                  kpiCard(
                    'LOANS IN OWED',
                    expression('@{chama.currency} @{chama.loans_in_outstanding}'),
                    '#DC2626',
                    '#DC2626',
                    '#FECACA',
                  ),
                ],
              }),
              // Chair Shortcuts
              container({
                orientation: 'horizontal',
                width: matchParent(),
                margins: { bottom: 14 },
                items: [
                  quickShortcut('Reports & CSV', 'summarize', [navPush('chama_reports')]),
                  container({ width: { type: 'fixed', value: 8 } }),
                  quickShortcut('Refresh Ledger', 'refresh', [
                    ...refreshAllActionSet('dash_ref'),
                    setVar('dash_ref_msg', 'chama.status_banner', 'Ledger recalculated from transactions'),
                  ]),
                ],
              }),
              // Defaulters Section
              new DivText({
                text: expression('MEMBERS BEHIND · @{chama.active_cycle_label} (@{toInteger(chama.defaulters_count)})'),
                font_size: 11,
                font_weight: 'bold',
                text_color: '#64748B',
                margins: { bottom: 8 },
              }),
              listBlock('chama.defaulters_json', defaulterRow, 8, 'All active members paid this cycle'),
              // Recent Transactions
              new DivText({
                text: 'RECENT LEDGER ENTRIES',
                font_size: 11,
                font_weight: 'bold',
                text_color: '#64748B',
                margins: { top: 16, bottom: 8 },
              }),
              listBlock('chama.recent_tx_json', recentTxRow, 8, 'No transactions recorded yet'),
            ],
          }),
        ],
      }),
    },
  ],
})