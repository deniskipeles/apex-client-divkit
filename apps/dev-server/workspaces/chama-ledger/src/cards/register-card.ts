import {
  BooleanVariable,
  DivGallery,
  DivImage,
  DivSolidBackground,
  DivState,
  DivText,
  NumberVariable,
  StringVariable,
  divCard,
  expression,
  matchParent,
  weighted,
  wrapContent,
} from '@divkitframework/jsonbuilder'
import {
  GRID_COLUMNS,
  auditAction,
  container,
  filterPill,
  formInput,
  headerBar,
  icon,
  listBlock,
  refreshAllActionSet,
  rowDayExpr,
  setVar,
  statusBadge,
} from './shared.ts'
import { dateField } from '../../../core/kit/custom.ts'
import { contributionForCellQuery } from '../queries.ts'
import { pickDay } from '../../../core/kit/actions.ts'
import { scrollPanel } from '../../../core/kit/div.ts'

const GRID_NAME_WIDTH = 92
const GRID_CELL_WIDTH = 78
const GRID_GAP = 6
const GRID_PADDING = 12
/** The grid is as wide as its columns, so the page scrolls sideways instead of squeezing them. */
const GRID_WIDTH = GRID_PADDING * 2 + GRID_NAME_WIDTH + GRID_COLUMNS * (GRID_CELL_WIDTH + GRID_GAP)

const gridColumnVariables = Array.from({ length: GRID_COLUMNS }, (_, index) => {
  const column = index + 1
  return [
    new StringVariable({ name: `chama.gc${column}_id`, value: '' }),
    new StringVariable({ name: `chama.gc${column}_label`, value: '' }),
    new StringVariable({ name: `chama.gc${column}_status`, value: 'pending' }),
  ]
}).flat()

const variables = [
  new StringVariable({ name: 'chama.reg_view', value: 'contributions' }),
  new StringVariable({ name: 'chama.cycles_json', value: '[]' }),
  new NumberVariable({ name: 'chama.cycles_count', value: 0 }),
  new StringVariable({ name: 'chama.grid_paid_json', value: '[]' }),
  ...gridColumnVariables,
  // Contribution modal
  new StringVariable({ name: 'chama.show_contrib_modal', value: 'closed' }),
  new StringVariable({ name: 'chama.contrib_member_id', value: '' }),
  // Set when the member already posted for the picked cycle: the form edits that row.
  new StringVariable({ name: 'chama.contrib_tx_id', value: '' }),
  new StringVariable({ name: 'chama.contrib_member_name', value: '' }),
  new StringVariable({ name: 'chama.contrib_cycle_id', value: 'cyc_3' }),
  new StringVariable({ name: 'chama.contrib_cycle_label', value: 'Cycle 3 · Dec 2026' }),
  new StringVariable({ name: 'chama.contrib_amount', value: '2000' }),
  new StringVariable({ name: 'chama.contrib_date', value: '' }),
  new StringVariable({ name: 'chama.contrib_date_label', value: '' }),
  new StringVariable({ name: 'chama.contrib_ref', value: '' }),
  new StringVariable({ name: 'chama.contrib_notes', value: '' }),
  new StringVariable({ name: 'chama.contrib_photo', value: '' }),
  new StringVariable({ name: 'chama.contrib_photo_status', value: 'IDLE' }),
  // Payout modal
  new StringVariable({ name: 'chama.show_payout_modal', value: 'closed' }),
  new StringVariable({ name: 'chama.pay_cycle_id', value: '' }),
  new StringVariable({ name: 'chama.pay_cycle_label', value: '' }),
  new StringVariable({ name: 'chama.pay_recipient_id', value: '' }),
  new StringVariable({ name: 'chama.pay_recipient_name', value: '' }),
  new StringVariable({ name: 'chama.pay_amount', value: '10000' }),
  new StringVariable({ name: 'chama.pay_ref', value: '' }),
  new StringVariable({ name: 'chama.pay_notes', value: '' }),
  new StringVariable({ name: 'chama.last_tx_id', value: '' }),
  // Cycle modal
  new StringVariable({ name: 'chama.show_cycle_modal', value: 'closed' }),
  new NumberVariable({ name: 'chama.cycle_no', value: 1 }),
  new StringVariable({ name: 'chama.cycle_label', value: '' }),
  new StringVariable({ name: 'chama.cycle_recipient_id', value: '' }),
  new StringVariable({ name: 'chama.cycle_recipient_name', value: '' }),
  new StringVariable({ name: 'chama.cycle_due_date', value: '' }),
  new StringVariable({ name: 'chama.cycle_due_label', value: '' }),
  new StringVariable({ name: 'chama.cycle_amount', value: '10000' }),
  new StringVariable({ name: 'chama.cycle_error', value: '' }),
  new StringVariable({ name: 'chama.cycle_errors_json', value: '' }),
  new BooleanVariable({ name: 'chama.cycle_save_ok', value: false }),
]

/**
 * One grid cell: whether `item` (the member row) has paid the column's cycle. A column with no
 * cycle behind it is `gone`, so a workspace with fewer cycles than columns shows fewer cells
 * instead of empty ones.
 */
const gridCell = (column: number) => {
  const id = `chama.gc${column}_id`
  const paid = `contains(chama.grid_paid_json, '"cycle_member":"' + ${id} + ':' + item.id + '"')`
  const pending = `chama.gc${column}_status == 'pending'`
  return container({
    width: { type: 'fixed', value: GRID_CELL_WIDTH },
    height: { type: 'fixed', value: 38 },
    visibility: expression(`@{${id} != '' ? 'visible' : 'gone'}`),
    background: [new DivSolidBackground({ color: expression(`@{${paid} ? '#DCFCE7' : (${pending} ? '#FEF3C7' : '#FEE2E2')}`) })],
    border: {
      corner_radius: 8,
      stroke: { color: expression(`@{${paid} ? '#86EFAC' : '#E2E8F0'}`), width: 1 },
    },
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions: [
      setVar(`c_mid_${column}`, 'chama.contrib_member_id', expression('@{item.id}')),
      setVar(`c_mname_${column}`, 'chama.contrib_member_name', expression('@{item.name}')),
      setVar(`c_cid_${column}`, 'chama.contrib_cycle_id', expression(`@{${id}}`)),
      setVar(`c_clbl_${column}`, 'chama.contrib_cycle_label', expression(`@{chama.gc${column}_label}`)),
      // The form starts blank, then the lookup below fills it when this member already paid.
      setVar(`c_tx_${column}`, 'chama.contrib_tx_id', ''),
      setVar(`c_amt_${column}`, 'chama.contrib_amount', expression('@{toString(toInteger(chama.contribution_amount))}')),
      // DivKit evaluates a typed `set_variable` itself, so these must be DivKit's own date
      // functions: `format_date(...)` is an app-only alias and left the field blank.
      setVar(`c_dt_${column}`, 'chama.contrib_date', expression("@{formatDateAsLocal(nowLocal(), 'yyyy-MM-dd')}")),
      setVar(`c_dtl_${column}`, 'chama.contrib_date_label', expression("@{formatDateAsLocal(nowLocal(), 'dd MMM yyyy')}")),
      setVar(`c_ref_${column}`, 'chama.contrib_ref', ''),
      setVar(`c_notes_${column}`, 'chama.contrib_notes', ''),
      setVar(`c_photo_${column}`, 'chama.contrib_photo', ''),
      setVar(`c_photo_st_${column}`, 'chama.contrib_photo_status', 'IDLE'),
      {
        log_id: `c_paid_${column}`,
        url: 'local-db://op/db.query',
        payload: {
          ...contributionForCellQuery(`@{${id}}`, '@{item.id}'),
          output: {
            id: 'chama.contrib_tx_id',
            amount: 'chama.contrib_amount',
            date: 'chama.contrib_date',
            date_label: 'chama.contrib_date_label',
            reference: 'chama.contrib_ref',
            notes: 'chama.contrib_notes',
            attachment_url: 'chama.contrib_photo',
          },
        },
      },
      setVar(`c_open_${column}`, 'chama.show_contrib_modal', 'open'),
    ],
    items: [
      new DivText({
        text: expression(`@{${paid} ? 'PAID' : (${pending} ? 'PENDING' : 'LATE')}`),
        font_size: 11,
        font_weight: 'bold',
        text_color: expression(`@{${paid} ? '#15803D' : (${pending} ? '#B45309' : '#DC2626')}`),
        text_alignment_horizontal: 'center',
      }),
    ],
  })
}

const gridColumnHeader = (column: number) =>
  container({
    width: { type: 'fixed', value: GRID_CELL_WIDTH },
    visibility: expression(`@{chama.gc${column}_id != '' ? 'visible' : 'gone'}`),
    items: [
      new DivText({
        text: expression(`@{chama.gc${column}_label}`),
        font_size: 10,
        font_weight: 'bold',
        text_color: '#64748B',
        text_alignment_horizontal: 'center',
        max_lines: 2,
      }),
    ],
  })

const registerRowCard = container({
  orientation: 'horizontal',
  width: matchParent(),
  item_spacing: GRID_GAP,
  background: [new DivSolidBackground({ color: '#FFFFFF' })],
  border: { corner_radius: 14, stroke: { color: '#E2E8F0', width: 1 } },
  paddings: { top: 10, bottom: 10, left: GRID_PADDING, right: GRID_PADDING },
  content_alignment_vertical: 'center',
  items: [
    container({
      orientation: 'vertical',
      width: { type: 'fixed', value: GRID_NAME_WIDTH },
      items: [
        new DivText({ text: expression('@{item.name}'), font_size: 13, font_weight: 'bold', text_color: '#0F172A', max_lines: 1 }),
        new DivText({ text: expression('@{item.member_no}'), font_size: 11, text_color: '#64748B' }),
      ],
    }),
    ...Array.from({ length: GRID_COLUMNS }, (_, index) => gridCell(index + 1)),
  ],
})

const cycleRowCard = container({
  orientation: 'vertical',
  width: matchParent(),
  background: [new DivSolidBackground({ color: '#FFFFFF' })],
  border: { corner_radius: 14, stroke: { color: '#E2E8F0', width: 1 } },
  paddings: { top: 12, bottom: 12, left: 12, right: 12 },
  items: [
    container({
      orientation: 'horizontal',
      width: matchParent(),
      content_alignment_vertical: 'center',
      items: [
        container({
          orientation: 'vertical',
          width: weighted(1),
          margins: { right: 8 },
          items: [
            new DivText({ text: expression('@{item.label}'), font_size: 14, font_weight: 'bold', text_color: '#0F172A', max_lines: 1 }),
            new DivText({
              text: expression(`Recipient: @{item.recipient_name} • Due @{${rowDayExpr('due_date')}}`),
              font_size: 11,
              text_color: '#64748B',
              margins: { top: 2 },
              max_lines: 1,
            }),
          ],
        }),
        statusBadge(
          expression("@{item.status == 'locked' ? 'LOCKED' : (item.status == 'paid' ? 'PAID' : 'PENDING')}"),
          expression("@{item.status == 'locked' ? '#E2E8F0' : (item.status == 'paid' ? '#DCFCE7' : '#FEF3C7')}"),
          expression("@{item.status == 'locked' ? '#334155' : (item.status == 'paid' ? '#15803D' : '#B45309')}"),
        ),
      ],
    }),
    container({
      orientation: 'horizontal',
      width: matchParent(),
      content_alignment_vertical: 'center',
      margins: { top: 10 },
      items: [
        new DivText({
          text: expression('Pot: @{chama.currency} @{item.expected_amount}'),
          font_size: 13,
          font_weight: 'bold',
          text_color: '#059669',
          width: weighted(1),
        }),
        container({
          width: { type: 'wrap_content' },
          background: [new DivSolidBackground({ color: '#064E3B' })],
          border: { corner_radius: 8 },
          paddings: { left: 12, right: 12, top: 6, bottom: 6 },
          visibility: expression("@{item.status == 'pending' ? 'visible' : 'gone'}"),
          actions: [
            setVar('p_cid', 'chama.pay_cycle_id', expression('@{item.id}')),
            setVar('p_clbl', 'chama.pay_cycle_label', expression('@{item.label}')),
            setVar('p_rid', 'chama.pay_recipient_id', expression('@{item.recipient_member_id}')),
            setVar('p_rname', 'chama.pay_recipient_name', expression('@{item.recipient_name}')),
            setVar('p_amt', 'chama.pay_amount', expression('@{toString(toInteger(item.expected_amount))}')),
            setVar('p_ref', 'chama.pay_ref', ''),
            setVar('p_notes', 'chama.pay_notes', 'Cycle payout'),
            setVar('p_open', 'chama.show_payout_modal', 'open'),
          ],
          items: [new DivText({ text: 'Record Payout', font_size: 12, font_weight: 'bold', text_color: '#FFFFFF' })],
        }),
        container({
          width: { type: 'wrap_content' },
          background: [new DivSolidBackground({ color: '#F1F5F9' })],
          border: { corner_radius: 8, stroke: { color: '#CBD5E1', width: 1 } },
          paddings: { left: 12, right: 12, top: 6, bottom: 6 },
          visibility: expression("@{item.status == 'paid' ? 'visible' : 'gone'}"),
          actions: [
            {
              log_id: 'lock_cycle',
              url: 'local-db://op/db.update',
              payload: { collection: 'cycles', id: '@{item.id}', data: { status: 'locked' } },
            },
            auditAction('aud_lock_cyc', 'LOCK_CYCLE', 'cycle', '@{item.id}', "@{'Locked ' + item.label}"),
            ...refreshAllActionSet('cyc_locked'),
          ],
          items: [new DivText({ text: 'Lock Cycle', font_size: 12, font_weight: 'bold', text_color: '#334155' })],
        }),
      ],
    }),
  ],
})

const contribModalLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{chama.show_contrib_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [{ log_id: 'contrib_scrim_noop', url: 'app://noop' }],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 18, left: 16, right: 16 },
      actions: [{ log_id: 'contrib_panel_noop', url: 'app://noop' }],
      items: [
        new DivText({
          text: expression("@{chama.contrib_tx_id != '' ? 'Edit Contribution' : 'Record Contribution'}"),
          font_size: 17,
          font_weight: 'bold',
          text_color: '#0F172A',
        }),
        new DivText({
          text: expression('@{chama.contrib_member_name} • @{chama.contrib_cycle_label}'),
          font_size: 12,
          text_color: '#059669',
          font_weight: 'bold',
          margins: { top: 2, bottom: 12 },
        }),
        new DivText({ text: 'AMOUNT RECEIVED', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 4 } }),
        formInput('in_contrib_amt', 'chama.contrib_amount', '2000', 'number'),
        new DivText({ text: 'DATE PAID', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 10, bottom: 4 } }),
        dateField({
          variable: 'chama.contrib_date',
          labelVariable: 'chama.contrib_date_label',
          id: 'in_contrib_date',
          placeholder: 'Pick the day paid',
          on_change: pickDay('chama.contrib_date', 'chama.contrib_date_label'),
        }),
        new DivText({ text: 'REFERENCE NUMBER', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 10, bottom: 4 } }),
        formInput('in_contrib_ref', 'chama.contrib_ref', 'e.g. CASH-DEC-03 or MPESA-REF'),
        new DivText({ text: 'NOTES', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 10, bottom: 4 } }),
        formInput('in_contrib_notes', 'chama.contrib_notes', 'Optional note'),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          height: { type: 'fixed', value: 42 },
          margins: { top: 10 },
          background: [new DivSolidBackground({ color: '#EFF6FF' })],
          border: { corner_radius: 10, stroke: { color: '#BFDBFE', width: 1 } },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          actions: [
            {
              log_id: 'contrib_attach_photo',
              url: 'tools://image-manipulation/resize',
              payload: { options: { max_dimension: '512', camera: 'true' }, output: { uri: 'chama.contrib_photo', status: 'chama.contrib_photo_status' } },
            },
          ],
          items: [
            icon('camera', '#2563EB', 18, { right: 8 }),
            new DivText({
              text: expression("@{chama.contrib_photo == '' ? 'Attach Proof / Receipt Photo' : 'Photo Attached ✓'}"),
              font_size: 12,
              font_weight: 'bold',
              text_color: '#2563EB',
              width: wrapContent(),
            }),
          ],
        }),
        new DivImage({
          image_url: expression('@{chama.contrib_photo}'),
          width: matchParent(),
          height: { type: 'fixed', value: 72 },
          scale: 'fit',
          margins: { top: 8 },
          visibility: expression("@{chama.contrib_photo != '' ? 'visible' : 'gone'}"),
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 14 },
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('close_contrib_modal', 'chama.show_contrib_modal', 'closed')],
              items: [new DivText({ text: 'Cancel', font_size: 13, font_weight: 'bold', text_color: '#475569', text_alignment_horizontal: 'center' })],
            }),
            container({ width: { type: 'fixed', value: 10 } }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#059669' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                setVar('sync_ca', 'chama.contrib_amount', expression('@{chama.contrib_amount}')),
                setVar('sync_cd', 'chama.contrib_date', expression('@{chama.contrib_date}')),
                setVar('sync_cr', 'chama.contrib_ref', expression('@{chama.contrib_ref}')),
                setVar('sync_cn', 'chama.contrib_notes', expression('@{chama.contrib_notes}')),
                {
                  // A blank `chama.contrib_tx_id` inserts; a set one re-writes the row the cell
                  // opened, so an edit never posts a second contribution for the same cycle.
                  log_id: 'save_contrib_tx',
                  url: 'local-db://op/db.upsert',
                  payload: {
                    id: 'chama.contrib_tx_id',
                    collection: 'transactions',
                    data: {
                      group_id: 'grp_default',
                      date: "@{chama.contrib_date != '' ? chama.contrib_date : format_date(now(), 'yyyy-MM-dd')}",
                      date_label: "@{chama.contrib_date_label != '' ? chama.contrib_date_label : format_date(now(), 'dd MMM yyyy')}",
                      type: 'Contribution',
                      direction: 'in',
                      member_id: '@{chama.contrib_member_id}',
                      party_name: '@{chama.contrib_member_name}',
                      cycle_id: '@{chama.contrib_cycle_id}',
                      cycle_label: '@{chama.contrib_cycle_label}',
                      loan_id: '',
                      amount: '@{toNumber(chama.contrib_amount)}',
                      reference: '@{chama.contrib_ref}',
                      notes: '@{chama.contrib_notes}',
                      attachment_url: '@{chama.contrib_photo}',
                      created_by: 'Chair',
                      created_at: "@{format_date(now(), 'yyyy-MM-dd HH:mm')}",
                      reverses_transaction_id: '',
                      reversed_by_transaction_id: '',
                      status: 'posted',
                    },
                    output: { id: 'chama.last_tx_id' },
                  },
                },
                auditAction(
                  'aud_contrib',
                  'RECORD_CONTRIBUTION',
                  'transaction',
                  '@{chama.last_tx_id}',
                  "@{chama.contrib_member_name + ' • ' + chama.contrib_cycle_label + ' • ' + chama.contrib_amount}",
                ),
                ...refreshAllActionSet('after_contrib'),
                setVar('done_contrib_modal', 'chama.show_contrib_modal', 'closed'),
              ],
              items: [
                new DivText({
                  text: expression("@{chama.contrib_tx_id != '' ? 'Save Changes' : 'Record Entry'}"),
                  font_size: 13,
                  font_weight: 'bold',
                  text_color: '#FFFFFF',
                  text_alignment_horizontal: 'center',
                }),
              ],
            }),
          ],
        }),
      ],
    }),
  ],
})


/** One member the cycle can pay out to; tapping it is the recipient choice. */
const cycleRecipientCard = container({
  orientation: 'horizontal',
  width: matchParent(),
  background: [new DivSolidBackground({ color: expression("@{chama.cycle_recipient_id == item.id ? '#DCFCE7' : '#F8FAFC'}") })],
  border: {
    corner_radius: 10,
    stroke: {
      color: expression("@{chama.cycle_recipient_id == item.id ? '#059669' : '#E2E8F0'}"),
      width: 1.5,
    },
  },
  paddings: { left: 10, right: 10, top: 8, bottom: 8 },
  content_alignment_vertical: 'center',
  actions: [
    setVar('pick_cycle_recipient_id', 'chama.cycle_recipient_id', expression('@{item.id}')),
    setVar('pick_cycle_recipient_name', 'chama.cycle_recipient_name', expression('@{item.name}')),
  ],
  items: [
    icon('person', expression("@{chama.cycle_recipient_id == item.id ? '#047857' : '#64748B'}"), 16, { right: 8 }),
    new DivText({
      width: weighted(1),
      text: expression('@{item.name}'),
      font_size: 13,
      font_weight: 'bold',
      text_color: expression("@{chama.cycle_recipient_id == item.id ? '#047857' : '#0F172A'}"),
      max_lines: 1,
    }),
    new DivText({
      width: wrapContent(),
      text: expression('@{item.member_no}'),
      font_size: 11,
      text_color: '#64748B',
    }),
  ],
})

/** What a cycle needs before it is worth storing: a name, a payee, a due date and a pot. */
const CYCLE_FORM_OK =
  "chama.cycle_label != '' && chama.cycle_recipient_id != '' && chama.cycle_due_date != '' && toNumber(chama.cycle_amount) > 0.0"

/**
 * Add the next cycle: who it pays, when it is due, and the expected pot.
 *
 * The cycle number is the next one after the stored list, the recipient comes from the members
 * the register already loaded (a typo'd name cannot be saved), and the due date goes through the
 * same `date_input` block as every other date in the workspace.
 */
const cycleModalLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{chama.show_cycle_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [{ log_id: 'cycle_scrim_noop', url: 'app://noop' }],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 18, left: 16, right: 16 },
      actions: [{ log_id: 'cycle_panel_noop', url: 'app://noop' }],
      items: [
        new DivText({ text: 'New Cycle', font_size: 17, font_weight: 'bold', text_color: '#0F172A' }),
        new DivText({
          text: expression("@{'Cycle ' + toString(toInteger(chama.cycle_no)) + ' of the rotation'}"),
          font_size: 12,
          text_color: '#059669',
          font_weight: 'bold',
          margins: { top: 2, bottom: 12 },
        }),
        new DivText({ text: 'CYCLE NAME', font_size: 10, font_weight: 'bold', letter_spacing: 1, text_color: '#94A3B8' }),
        formInput('cycle_label_input', 'chama.cycle_label', 'e.g. Cycle 4 · Jan 2027', 'single_line_text', matchParent()),
        new DivText({ text: 'PAYS OUT TO', font_size: 10, font_weight: 'bold', letter_spacing: 1, text_color: '#94A3B8', margins: { top: 12 } }),
        listBlock('chama.members_json', cycleRecipientCard, 6, 'Add members before creating a cycle'),
        new DivText({ text: 'DUE DATE', font_size: 10, font_weight: 'bold', letter_spacing: 1, text_color: '#94A3B8', margins: { top: 12 } }),
        dateField({
          variable: 'chama.cycle_due_date',
          labelVariable: 'chama.cycle_due_label',
          id: 'in_cycle_due',
          placeholder: 'Pick the due date',
          emptyLabel: 'No due date picked yet',
          on_change: pickDay('chama.cycle_due_date', 'chama.cycle_due_label'),
        }),
        new DivText({ text: 'EXPECTED POT', font_size: 10, font_weight: 'bold', letter_spacing: 1, text_color: '#94A3B8', margins: { top: 12 } }),
        formInput('cycle_amount_input', 'chama.cycle_amount', '10000', 'number', matchParent()),
        new DivText({
          text: expression('@{chama.cycle_error}'),
          font_size: 11,
          font_weight: 'bold',
          text_color: '#B91C1C',
          visibility: expression("@{chama.cycle_error == '' ? 'gone' : 'visible'}"),
          margins: { top: 8 },
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 14 },
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('close_cycle_modal', 'chama.show_cycle_modal', 'closed')],
              items: [new DivText({ text: 'Cancel', font_size: 13, font_weight: 'bold', text_color: '#475569', text_alignment_horizontal: 'center' })],
            }),
            container({ width: { type: 'fixed', value: 10 } }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#059669' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                // DivInput writes into DivKit's controller only; mirror the typed text first.
                setVar('sync_cycle_label', 'chama.cycle_label', expression('@{chama.cycle_label}')),
                setVar('sync_cycle_amount', 'chama.cycle_amount', expression('@{chama.cycle_amount}')),
                setVar('reset_cycle_save_ok', 'chama.cycle_save_ok', false, 'boolean'),
                // A half-filled form is answered in the panel, not stored: the upsert is skipped
                // and the modal stays open because `cycle_save_ok` never flips.
                setVar(
                  'cycle_validate',
                  'chama.cycle_error',
                  expression(`@{${CYCLE_FORM_OK} ? '' : 'Name, recipient, due date and pot are required'}`),
                ),
                {
                  log_id: 'save_cycle_upsert',
                  url: 'local-db://op/db.upsert',
                  // DivKit's own `is_enabled`: a half-filled form never reaches the engine.
                  is_enabled: `@{${CYCLE_FORM_OK}}`,
                  payload: {
                    collection: 'cycles',
                    data: {
                      group_id: 'grp_default',
                      cycle_no: '@{toInteger(chama.cycle_no)}',
                      label: '@{chama.cycle_label}',
                      recipient_member_id: '@{chama.cycle_recipient_id}',
                      recipient_name: '@{chama.cycle_recipient_name}',
                      due_date: '@{chama.cycle_due_date}',
                      due_date_label: '@{chama.cycle_due_label}',
                      expected_amount: '@{toNumber(chama.cycle_amount)}',
                      status: 'pending',
                      payout_transaction_id: '',
                      paid_date: '',
                    },
                    output: {
                      id: 'chama.last_cycle_id',
                      ok: 'chama.cycle_save_ok',
                      errors_json: 'chama.cycle_errors_json',
                    },
                  },
                },
                // The engine's own rejection replaces the panel's message; a stored row reports
                // `{}` for its (empty) error list, which is not a message, so success clears it.
                setVar(
                  'cycle_error_from_engine',
                  'chama.cycle_error',
                  expression(
                    "@{chama.cycle_save_ok || chama.cycle_errors_json == '' ? chama.cycle_error : chama.cycle_errors_json}",
                  ),
                ),
                auditAction(
                  'aud_new_cycle',
                  'CREATE_CYCLE',
                  'cycle',
                  '@{chama.last_cycle_id}',
                  "@{chama.cycle_label + ' • ' + chama.cycle_recipient_name}",
                ),
                ...refreshAllActionSet('after_new_cycle'),
                setVar(
                  'clear_cycle_error_on_ok',
                  'chama.cycle_error',
                  expression("@{chama.cycle_save_ok ? '' : chama.cycle_error}"),
                ),
                setVar(
                  'close_cycle_modal_on_ok',
                  'chama.show_cycle_modal',
                  expression("@{chama.cycle_save_ok ? 'closed' : 'open'}"),
                ),
              ],
              items: [new DivText({ text: 'Create Cycle', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
      ],
    }),
  ],
})

const payoutModalLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{chama.show_payout_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [{ log_id: 'pay_scrim_noop', url: 'app://noop' }],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 18, left: 16, right: 16 },
      actions: [{ log_id: 'pay_panel_noop', url: 'app://noop' }],
      items: [
        new DivText({ text: 'Record Cycle Payout', font_size: 17, font_weight: 'bold', text_color: '#0F172A' }),
        new DivText({
          text: expression('@{chama.pay_cycle_label} → @{chama.pay_recipient_name}'),
          font_size: 12,
          text_color: '#059669',
          font_weight: 'bold',
          margins: { top: 2, bottom: 12 },
        }),
        new DivText({ text: 'PAYOUT AMOUNT', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 4 } }),
        formInput('in_pay_amt', 'chama.pay_amount', '10000', 'number'),
        new DivText({ text: 'REFERENCE NUMBER', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 10, bottom: 4 } }),
        formInput('in_pay_ref', 'chama.pay_ref', 'e.g. PAY-003'),
        new DivText({ text: 'NOTES', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 10, bottom: 4 } }),
        formInput('in_pay_notes', 'chama.pay_notes', 'Paid externally'),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 14 },
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('close_pay_modal', 'chama.show_payout_modal', 'closed')],
              items: [new DivText({ text: 'Cancel', font_size: 13, font_weight: 'bold', text_color: '#475569', text_alignment_horizontal: 'center' })],
            }),
            container({ width: { type: 'fixed', value: 10 } }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#064E3B' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                setVar('sync_pa', 'chama.pay_amount', expression('@{chama.pay_amount}')),
                setVar('sync_pr', 'chama.pay_ref', expression('@{chama.pay_ref}')),
                setVar('sync_pn', 'chama.pay_notes', expression('@{chama.pay_notes}')),
                {
                  log_id: 'insert_payout_tx',
                  url: 'local-db://op/db.insert',
                  payload: {
                    collection: 'transactions',
                    data: {
                      group_id: 'grp_default',
                      date: "@{format_date(now(), 'yyyy-MM-dd')}",
                      date_label: "@{format_date(now(), 'dd MMM yyyy')}",
                      type: 'Payout',
                      direction: 'out',
                      member_id: '@{chama.pay_recipient_id}',
                      party_name: '@{chama.pay_recipient_name}',
                      cycle_id: '@{chama.pay_cycle_id}',
                      cycle_label: '@{chama.pay_cycle_label}',
                      loan_id: '',
                      amount: '@{toNumber(chama.pay_amount)}',
                      reference: '@{chama.pay_ref}',
                      notes: '@{chama.pay_notes}',
                      attachment_url: '',
                      created_by: 'Chair',
                      created_at: "@{format_date(now(), 'yyyy-MM-dd HH:mm')}",
                      reverses_transaction_id: '',
                      reversed_by_transaction_id: '',
                      status: 'posted',
                    },
                    output: { id: 'chama.last_tx_id' },
                  },
                },
                {
                  log_id: 'mark_cycle_paid',
                  url: 'local-db://op/db.update',
                  payload: {
                    collection: 'cycles',
                    id: '@{chama.pay_cycle_id}',
                    data: {
                      status: 'paid',
                      payout_transaction_id: '@{chama.last_tx_id}',
                      paid_date: "@{format_date(now(), 'yyyy-MM-dd')}",
date_label: "@{format_date(now(), 'dd MMM yyyy')}",
                    },
                  },
                },
                auditAction(
                  'aud_payout',
                  'RECORD_PAYOUT',
                  'cycle',
                  '@{chama.pay_cycle_id}',
                  "@{chama.pay_cycle_label + ' paid to ' + chama.pay_recipient_name}",
                ),
                ...refreshAllActionSet('after_payout'),
                setVar('done_pay_modal', 'chama.show_payout_modal', 'closed'),
              ],
              items: [new DivText({ text: 'Confirm Payout', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
      ],
    }),
  ],
})

const gridHeaderRow = container({
  orientation: 'horizontal',
  width: matchParent(),
  item_spacing: GRID_GAP,
  paddings: { left: GRID_PADDING, right: GRID_PADDING, bottom: 8 },
  items: [
    new DivText({
      text: 'MEMBER',
      width: { type: 'fixed', value: GRID_NAME_WIDTH },
      font_size: 10,
      font_weight: 'bold',
      letter_spacing: 1,
      text_color: '#94A3B8',
    }),
    ...Array.from({ length: GRID_COLUMNS }, (_, index) => gridColumnHeader(index + 1)),
  ],
})

/**
 * The grid is one wide sheet: the member column plus one column per cycle, newest cycle first.
 * It is wider than the screen on purpose, so the page scrolls sideways and the columns stay
 * lined up with their headers instead of each row scrolling on its own.
 */
const contributionsTabView = new DivGallery({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  paddings: { top: 8, bottom: 12, left: 12, right: 12 },
  items: [
    new DivGallery({
      orientation: 'horizontal',
      width: matchParent(),
      height: wrapContent(),
      items: [
        container({
          orientation: 'vertical',
          width: { type: 'fixed', value: GRID_WIDTH },
          items: [gridHeaderRow, listBlock('chama.members_json', registerRowCard, 10, 'No members registered')],
        }),
      ],
    }),
    new DivText({
      text: 'Swipe sideways for earlier cycles — the newest is first',
      font_size: 11,
      text_color: '#64748B',
      margins: { top: 8 },
      visibility: expression(`@{chama.cycles_count > ${GRID_COLUMNS} ? 'visible' : 'gone'}`),
    }),
  ],
})

const payoutsTabView = new DivGallery({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  paddings: { top: 8, bottom: 12, left: 12, right: 12 },
  items: [
    container({
      orientation: 'horizontal',
      width: matchParent(),
      content_alignment_vertical: 'center',
      margins: { bottom: 8 },
      items: [
        new DivText({
          width: weighted(1),
          text: 'ROTATION',
          font_size: 10,
          font_weight: 'bold',
          letter_spacing: 1,
          text_color: '#94A3B8',
        }),
        container({
          orientation: 'horizontal',
          width: wrapContent(),
          height: { type: 'fixed', value: 34 },
          paddings: { left: 12, right: 12 },
          background: [new DivSolidBackground({ color: '#059669' })],
          border: { corner_radius: 10 },
          content_alignment_vertical: 'center',
          actions: [
            // The next cycle number is one past the list the register already holds, and the
            // name follows it, so the operator only picks the recipient and the date.
            setVar(
              'cycle_next_no',
              'chama.cycle_no',
              expression('@{toInteger(chama.cycles_count) + 1.0}'),
              'number',
            ),
            setVar(
              'cycle_next_label',
              'chama.cycle_label',
              expression("@{'Cycle ' + toString(toInteger(chama.cycles_count) + 1)}"),
            ),
            setVar('cycle_clear_recipient', 'chama.cycle_recipient_id', ''),
            setVar('cycle_clear_recipient_name', 'chama.cycle_recipient_name', ''),
            setVar('cycle_clear_due', 'chama.cycle_due_date', ''),
            setVar('cycle_clear_due_label', 'chama.cycle_due_label', ''),
            setVar('cycle_clear_error', 'chama.cycle_error', ''),
            setVar('open_cycle_modal', 'chama.show_cycle_modal', 'open'),
          ],
          items: [
            icon('add', '#FFFFFF', 14, { right: 4 }),
            new DivText({ text: 'New cycle', font_size: 12, font_weight: 'bold', text_color: '#FFFFFF' }),
          ],
        }),
      ],
    }),
    listBlock('chama.cycles_json', cycleRowCard, 10, 'No cycles configured'),
  ],
})

export const registerCard = divCard({}, {
  log_id: 'chama_register_card',
  variables,
  states: [
    {
      state_id: 0,
      div: container({
        orientation: 'overlap',
        width: matchParent(),
        height: matchParent(),
        items: [
          container({
            orientation: 'vertical',
            width: matchParent(),
            height: matchParent(),
            background: [new DivSolidBackground({ color: '#F8FAFC' })],
            items: [
              headerBar(
                'Register & Payouts',
                'Tap any cell to record external cash received',
              ),
              container({
                orientation: 'horizontal',
                width: matchParent(),
                paddings: { top: 10, bottom: 6, left: 12, right: 12 },
                items: [
                  filterPill('rv', 'chama.reg_view', 'Contributions Grid', 'contributions'),
                  container({ width: { type: 'fixed', value: 8 } }),
                  filterPill('rv', 'chama.reg_view', 'Payouts & Rotation', 'payouts'),
                ],
              }),
              container({
                orientation: 'vertical',
                width: matchParent(),
                height: weighted(1),
                items: [
                  new DivState({
                    id: 'reg_state_view',
                    width: matchParent(),
                    height: matchParent(),
                    state_id_variable: 'chama.reg_view',
                    default_state_id: 'contributions',
                    states: [
                      { state_id: 'contributions', div: contributionsTabView },
                      { state_id: 'payouts', div: payoutsTabView },
                    ],
                  }),
                ],
              }),
            ],
          }),
          contribModalLayer,
          payoutModalLayer,
          cycleModalLayer,
        ],
      }),
    },
  ],
})