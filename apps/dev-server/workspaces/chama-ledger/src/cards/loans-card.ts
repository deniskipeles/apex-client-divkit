import {
  DivGallery,
  DivSolidBackground,
  DivState,
  DivText,
  NumberVariable,
  StringVariable,
  divCard,
  expression,
  matchParent,
  weighted,
} from '@divkitframework/jsonbuilder'
import { loanBalanceSummaryQuery, loanRepaymentsQuery } from '../queries.ts'
import {
  auditAction,
  container,
  filterPill,
  formInput,
  headerBar,
  listBlock,
  refreshAllActionSet,
  rowDayExpr,
  setVar,
  statusBadge,
} from './shared.ts'
import { dateInput } from '../../../core/kit/custom.ts'
import { dateAction, pickDay } from '../../../core/kit/actions.ts'
import { scrollPanel } from '../../../core/kit/div.ts'

/**
 * A loan falls due 30 days out: today, then the offset, then the readable label.
 *
 * A `date://` url is evaluated by DivKit before the app sees it, so it may only reference
 * variables — `format_date(now(), …)` there is an unknown function to DivKit and drops the action.
 */
const dueIn30Days = [
  dateAction('now', { format: 'yyyy-MM-dd', out: 'chama.form_loan_today' }),
  dateAction('add', { value: '@{chama.form_loan_today}', input_format: 'yyyy-MM-dd', days: 30, format: 'yyyy-MM-dd', out: 'chama.form_loan_due' }),
  dateAction('format', { value: '@{chama.form_loan_due}', input_format: 'yyyy-MM-dd', format: 'dd MMM yyyy', out: 'chama.form_loan_due_label' }),
]

const variables = [
  new StringVariable({ name: 'chama.loan_tab', value: 'out' }),
  new StringVariable({ name: 'chama.loans_out_json', value: '[]' }),
  new NumberVariable({ name: 'chama.loans_out_count', value: 0 }),
  new StringVariable({ name: 'chama.loans_in_json', value: '[]' }),
  new NumberVariable({ name: 'chama.loans_in_count', value: 0 }),
  // Issue / borrow loan modal
  new StringVariable({ name: 'chama.show_loan_modal', value: 'closed' }),
  new StringVariable({ name: 'chama.form_loan_dir', value: 'out' }),
  new StringVariable({ name: 'chama.form_loan_member_id', value: '' }),
  new StringVariable({ name: 'chama.form_loan_party', value: '' }),
  new StringVariable({ name: 'chama.form_loan_principal', value: '' }),
  new StringVariable({ name: 'chama.form_loan_rate', value: '10' }),
  new StringVariable({ name: 'chama.form_loan_today', value: '' }),
  new StringVariable({ name: 'chama.form_loan_due', value: '' }),
  new StringVariable({ name: 'chama.form_loan_due_label', value: '' }),
  new StringVariable({ name: 'chama.form_loan_ref', value: '' }),
  new StringVariable({ name: 'chama.last_loan_id', value: '' }),
  // Loan detail + repayment modal
  new StringVariable({ name: 'chama.show_repay_modal', value: 'closed' }),
  new StringVariable({ name: 'chama.sel_loan_id', value: '' }),
  new StringVariable({ name: 'chama.sel_loan_dir', value: 'out' }),
  new StringVariable({ name: 'chama.sel_loan_party', value: '' }),
  new StringVariable({ name: 'chama.sel_loan_member_id', value: '' }),
  new NumberVariable({ name: 'chama.sel_loan_principal', value: 0 }),
  new NumberVariable({ name: 'chama.sel_loan_interest', value: 0 }),
  new NumberVariable({ name: 'chama.sel_loan_repaid', value: 0 }),
  new NumberVariable({ name: 'chama.sel_loan_outstanding', value: 0 }),
  new StringVariable({ name: 'chama.sel_loan_status', value: 'active' }),
  new StringVariable({ name: 'chama.sel_loan_repayments_json', value: '[]' }),
  new StringVariable({ name: 'chama.repay_principal', value: '' }),
  new StringVariable({ name: 'chama.repay_interest', value: '' }),
  new StringVariable({ name: 'chama.repay_ref', value: '' }),
  new StringVariable({ name: 'chama.repay_notes', value: '' }),
]

const loanRowCard = container({
  orientation: 'vertical',
  width: matchParent(),
  background: [new DivSolidBackground({ color: '#FFFFFF' })],
  border: { corner_radius: 14, stroke: { color: '#E2E8F0', width: 1 } },
  paddings: { top: 12, bottom: 12, left: 12, right: 12 },
  actions: [
    setVar('sl_id', 'chama.sel_loan_id', expression('@{item.id}')),
    setVar('sl_dir', 'chama.sel_loan_dir', expression('@{item.direction}')),
    setVar('sl_party', 'chama.sel_loan_party', expression('@{item.party_name}')),
    setVar('sl_mid', 'chama.sel_loan_member_id', expression('@{item.member_id}')),
    setVar('sl_prin', 'chama.sel_loan_principal', expression('@{item.principal}'), 'number'),
    setVar('sl_int', 'chama.sel_loan_interest', expression('@{item.interest_charged}'), 'number'),
    setVar('sl_st', 'chama.sel_loan_status', expression('@{item.status}')),
    setVar('sl_rp', 'chama.repay_principal', ''),
    setVar('sl_ri', 'chama.repay_interest', ''),
    setVar('sl_rref', 'chama.repay_ref', ''),
    setVar('sl_rnotes', 'chama.repay_notes', ''),
    {
      log_id: 'load_loan_bal',
      url: 'local-db://op/db.query',
      payload: {
        ...loanBalanceSummaryQuery('@{item.id}'),
        output: {
          total_repaid: 'chama.sel_loan_repaid',
          outstanding: 'chama.sel_loan_outstanding',
        },
      },
    },
    {
      log_id: 'load_loan_reps',
      url: 'local-db://op/db.query',
      payload: {
        ...loanRepaymentsQuery('@{item.id}'),
        output: { _json: 'chama.sel_loan_repayments_json' },
      },
    },
    setVar('sl_open', 'chama.show_repay_modal', 'open'),
  ],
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
            new DivText({ text: expression('@{item.party_name}'), font_size: 14, font_weight: 'bold', text_color: '#0F172A', max_lines: 1 }),
            new DivText({
              text: expression(`Principal @{chama.currency} @{item.principal} (@{item.interest_rate}% int.) • Due @{${rowDayExpr('due_date')}}`),
              font_size: 11,
              text_color: '#64748B',
              margins: { top: 2 },
              max_lines: 1,
            }),
          ],
        }),
        statusBadge(
          expression("@{item.status == 'overdue' ? 'OVERDUE' : (item.status == 'closed' ? 'CLOSED' : 'ACTIVE')}"),
          expression("@{item.status == 'overdue' ? '#FEE2E2' : (item.status == 'closed' ? '#F1F5F9' : '#DCFCE7')}"),
          expression("@{item.status == 'overdue' ? '#DC2626' : (item.status == 'closed' ? '#64748B' : '#15803D')}"),
        ),
      ],
    }),
    container({
      orientation: 'horizontal',
      width: matchParent(),
      margins: { top: 8 },
      items: [
        new DivText({ text: expression('Repaid: @{chama.currency} @{item.paid_amount}'), font_size: 12, text_color: '#475569', width: weighted(1) }),
        new DivText({
          text: expression('Balance: @{chama.currency} @{item.outstanding}'),
          font_size: 13,
          font_weight: 'bold',
          text_color: expression("@{item.outstanding > 0 ? '#DC2626' : '#059669'}"),
        }),
      ],
    }),
  ],
})

const repayHistoryRow = container({
  orientation: 'horizontal',
  width: matchParent(),
  paddings: { top: 6, bottom: 6 },
  items: [
    new DivText({
      text: expression(`@{${rowDayExpr('date')}} • P:@{item.principal_portion} + I:@{item.interest_portion}`),
      font_size: 11,
      text_color: '#334155',
      width: weighted(1),
    }),
    new DivText({ text: expression('@{chama.currency} @{item.amount}'), font_size: 12, font_weight: 'bold', text_color: '#059669' }),
  ],
})

const newLoanModalLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{chama.show_loan_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [{ log_id: 'ln_scrim_noop', url: 'app://noop' }],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 18, left: 16, right: 16 },
      actions: [{ log_id: 'ln_panel_noop', url: 'app://noop' }],
      items: [
        new DivText({
          text: expression("@{chama.form_loan_dir == 'out' ? 'Issue Loan Out (to Member)' : 'Record Loan In (Group Borrowing)'}"),
          font_size: 16,
          font_weight: 'bold',
          text_color: '#0F172A',
          margins: { bottom: 12 },
        }),
        new DivText({
          text: expression("@{chama.form_loan_dir == 'out' ? 'BORROWER NAME' : 'LENDER NAME'}"),
          font_size: 10,
          font_weight: 'bold',
          text_color: '#64748B',
          margins: { bottom: 4 },
        }),
        formInput('in_loan_party', 'chama.form_loan_party', 'Member or lender full name'),
        new DivText({
          text: 'MEMBER ID (OPTIONAL, e.g. mem_4)',
          font_size: 10,
          font_weight: 'bold',
          text_color: '#64748B',
          margins: { top: 8, bottom: 4 },
        }),
        formInput('in_loan_mid', 'chama.form_loan_member_id', 'mem_4'),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 10 },
          items: [
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'PRINCIPAL', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 4 } }),
                formInput('in_loan_prin', 'chama.form_loan_principal', '5000', 'number'),
              ],
            }),
            container({ width: { type: 'fixed', value: 8 } }),
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'INTEREST %', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 4 } }),
                formInput('in_loan_rate', 'chama.form_loan_rate', '10', 'number'),
              ],
            }),
          ],
        }),
        new DivText({ text: 'DUE DATE', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 10, bottom: 4 } }),
        dateInput({
          variable: 'chama.form_loan_due',
          id: 'in_loan_due',
          placeholder: 'Pick the due day',
          on_change: pickDay('chama.form_loan_due', 'chama.form_loan_due_label'),
          width: matchParent(),
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 6 },
          content_alignment_vertical: 'center',
          items: [
            new DivText({
              text: expression("@{chama.form_loan_due_label != '' ? chama.form_loan_due_label : 'No due date picked yet'}"),
              font_size: 12,
              text_color: '#475569',
              width: weighted(1),
            }),
            container({
              width: { type: 'wrap_content' },
              height: { type: 'fixed', value: 30 },
              paddings: { left: 12, right: 12 },
              background: [new DivSolidBackground({ color: '#EFF6FF' })],
              border: { corner_radius: 8, stroke: { color: '#BFDBFE', width: 1 } },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: dueIn30Days,
              items: [new DivText({ text: 'In 30 days', font_size: 11, font_weight: 'bold', text_color: '#1D4ED8' })],
            }),
          ],
        }),
        new DivText({ text: 'REFERENCE', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 10, bottom: 4 } }),
        formInput('in_loan_ref', 'chama.form_loan_ref', 'e.g. LN-003'),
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
              actions: [setVar('close_ln_modal', 'chama.show_loan_modal', 'closed')],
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
                setVar('sync_lp', 'chama.form_loan_party', expression('@{chama.form_loan_party}')),
                setVar('sync_lmid', 'chama.form_loan_member_id', expression('@{chama.form_loan_member_id}')),
                setVar('sync_lpr', 'chama.form_loan_principal', expression('@{chama.form_loan_principal}')),
                setVar('sync_lr', 'chama.form_loan_rate', expression('@{chama.form_loan_rate}')),
                setVar('sync_ld', 'chama.form_loan_due', expression('@{chama.form_loan_due}')),
                setVar('sync_lref', 'chama.form_loan_ref', expression('@{chama.form_loan_ref}')),
                {
                  log_id: 'insert_loan_record',
                  url: 'local-db://op/db.insert',
                  payload: {
                    collection: 'loans',
                    data: {
                      group_id: 'grp_default',
                      direction: '@{chama.form_loan_dir}',
                      member_id: '@{chama.form_loan_member_id}',
                      party_name: '@{chama.form_loan_party}',
                      principal: '@{toNumber(chama.form_loan_principal)}',
                      interest_rate: '@{toNumber(chama.form_loan_rate)}',
                      interest_charged: '@{round(toNumber(chama.form_loan_principal) * toNumber(chama.form_loan_rate)) / 100}',
                      start_date: "@{format_date(now(), 'yyyy-MM-dd')}",
                      due_date: "@{chama.form_loan_due != '' ? chama.form_loan_due : format_date(now(), 'yyyy-MM-dd')}",
                      due_date_label: "@{chama.form_loan_due_label != '' ? chama.form_loan_due_label : format_date(now(), 'dd MMM yyyy')}",
                      disburse_tx_id: '',
                      status: 'active',
                    },
                    output: { id: 'chama.last_loan_id' },
                  },
                },
                {
                  log_id: 'insert_loan_tx',
                  url: 'local-db://op/db.insert',
                  payload: {
                    collection: 'transactions',
                    data: {
                      group_id: 'grp_default',
                      date: "@{format_date(now(), 'yyyy-MM-dd')}",
                      date_label: "@{format_date(now(), 'dd MMM yyyy')}",
                      type: "@{chama.form_loan_dir == 'out' ? 'Loan Out' : 'Loan In'}",
                      direction: "@{chama.form_loan_dir == 'out' ? 'out' : 'in'}",
                      member_id: '@{chama.form_loan_member_id}',
                      party_name: '@{chama.form_loan_party}',
                      cycle_id: '',
                      cycle_label: '',
                      loan_id: '@{chama.last_loan_id}',
                      amount: '@{toNumber(chama.form_loan_principal)}',
                      reference: '@{chama.form_loan_ref}',
                      notes: "@{'Interest rate: ' + chama.form_loan_rate + '% • Due ' + chama.form_loan_due}",
                      attachment_url: '',
                      created_by: 'Chair',
                      created_at: "@{format_date(now(), 'yyyy-MM-dd HH:mm')}",
                      reverses_transaction_id: '',
                      reversed_by_transaction_id: '',
                      status: 'posted',
                    },
                  },
                },
                auditAction(
                  'aud_loan_new',
                  'ISSUE_LOAN',
                  'loan',
                  '@{chama.last_loan_id}',
                  "@{chama.form_loan_dir + ' • ' + chama.form_loan_party + ' • ' + chama.form_loan_principal}",
                ),
                ...refreshAllActionSet('after_loan_new'),
                setVar('done_ln_modal', 'chama.show_loan_modal', 'closed'),
              ],
              items: [new DivText({ text: 'Save Loan', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
      ],
    }),
  ],
})

const repayModalLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{chama.show_repay_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [{ log_id: 'rp_scrim_noop', url: 'app://noop' }],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 18, left: 16, right: 16 },
      actions: [{ log_id: 'rp_panel_noop', url: 'app://noop' }],
      items: [
        new DivText({ text: expression('@{chama.sel_loan_party}'), font_size: 17, font_weight: 'bold', text_color: '#0F172A' }),
        new DivText({
          text: expression('Outstanding: @{chama.currency} @{chama.sel_loan_outstanding} (Repaid @{chama.sel_loan_repaid})'),
          font_size: 12,
          font_weight: 'bold',
          text_color: '#DC2626',
          margins: { top: 2, bottom: 10 },
        }),
        listBlock('chama.sel_loan_repayments_json', repayHistoryRow, 4, 'No repayments recorded yet'),
        container({ width: matchParent(), height: { type: 'fixed', value: 1 }, background: [new DivSolidBackground({ color: '#E2E8F0' })], margins: { top: 10, bottom: 10 } }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'PRINCIPAL PART', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 4 } }),
                formInput('in_rp_prin', 'chama.repay_principal', '1000', 'number'),
              ],
            }),
            container({ width: { type: 'fixed', value: 8 } }),
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'INTEREST PART', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 4 } }),
                formInput('in_rp_int', 'chama.repay_interest', '100', 'number'),
              ],
            }),
          ],
        }),
        new DivText({ text: 'REFERENCE', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 8, bottom: 4 } }),
        formInput('in_rp_ref', 'chama.repay_ref', 'e.g. REP-102'),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 14 },
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 40 },
              background: [new DivSolidBackground({ color: '#FEE2E2' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              margins: { right: 6 },
              visibility: expression("@{chama.sel_loan_status == 'active' ? 'visible' : 'gone'}"),
              actions: [
                {
                  log_id: 'mark_loan_overdue',
                  url: 'local-db://op/db.update',
                  payload: { collection: 'loans', id: '@{chama.sel_loan_id}', data: { status: 'overdue' } },
                },
                ...refreshAllActionSet('after_overdue'),
                setVar('close_rp_ov', 'chama.show_repay_modal', 'closed'),
              ],
              items: [new DivText({ text: 'Overdue', font_size: 12, font_weight: 'bold', text_color: '#DC2626', text_alignment_horizontal: 'center' })],
            }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 40 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              margins: { right: 6 },
              actions: [setVar('close_rp_cancel', 'chama.show_repay_modal', 'closed')],
              items: [new DivText({ text: 'Close', font_size: 12, font_weight: 'bold', text_color: '#475569', text_alignment_horizontal: 'center' })],
            }),
            container({
              width: weighted(1.5),
              height: { type: 'fixed', value: 40 },
              background: [new DivSolidBackground({ color: '#059669' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                setVar('sync_rp_p', 'chama.repay_principal', expression('@{chama.repay_principal}')),
                setVar('sync_rp_i', 'chama.repay_interest', expression('@{chama.repay_interest}')),
                setVar('sync_rp_r', 'chama.repay_ref', expression('@{chama.repay_ref}')),
                {
                  log_id: 'insert_repayment_tx',
                  url: 'local-db://op/db.insert',
                  payload: {
                    collection: 'transactions',
                    data: {
                      group_id: 'grp_default',
                      date: "@{format_date(now(), 'yyyy-MM-dd')}",
                      date_label: "@{format_date(now(), 'dd MMM yyyy')}",
                      type: "@{chama.sel_loan_dir == 'out' ? 'Loan Repayment Received' : 'Loan Repayment Made'}",
                      direction: "@{chama.sel_loan_dir == 'out' ? 'in' : 'out'}",
                      member_id: '@{chama.sel_loan_member_id}',
                      party_name: '@{chama.sel_loan_party}',
                      cycle_id: '',
                      cycle_label: '',
                      loan_id: '@{chama.sel_loan_id}',
                      amount: '@{toNumber(chama.repay_principal) + toNumber(chama.repay_interest)}',
                      reference: '@{chama.repay_ref}',
                      notes: "@{'Principal ' + chama.repay_principal + ' + Interest ' + chama.repay_interest}",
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
                  log_id: 'insert_repayment_row',
                  url: 'local-db://op/db.insert',
                  payload: {
                    collection: 'loan_repayments',
                    data: {
                      loan_id: '@{chama.sel_loan_id}',
                      direction: '@{chama.sel_loan_dir}',
                      date: "@{format_date(now(), 'yyyy-MM-dd')}",
                      date_label: "@{format_date(now(), 'dd MMM yyyy')}",
                      amount: '@{toNumber(chama.repay_principal) + toNumber(chama.repay_interest)}',
                      principal_portion: '@{toNumber(chama.repay_principal)}',
                      interest_portion: '@{toNumber(chama.repay_interest)}',
                      reference: '@{chama.repay_ref}',
                      notes: '',
                      transaction_id: '@{chama.last_tx_id}',
                      status: 'posted',
                    },
                  },
                },
                {
                  log_id: 'maybe_close_loan',
                  url: 'local-db://op/db.update',
                  payload: {
                    collection: 'loans',
                    id: '@{chama.sel_loan_id}',
                    data: {
                      status: "@{(toNumber(chama.repay_principal) + toNumber(chama.repay_interest)) >= chama.sel_loan_outstanding ? 'closed' : chama.sel_loan_status}",
                    },
                  },
                },
                auditAction(
                  'aud_repay',
                  'RECORD_REPAYMENT',
                  'loan',
                  '@{chama.sel_loan_id}',
                  "@{chama.sel_loan_party + ' P:' + chama.repay_principal + ' I:' + chama.repay_interest}",
                ),
                ...refreshAllActionSet('after_repay'),
                setVar('done_rp_modal', 'chama.show_repay_modal', 'closed'),
              ],
              items: [new DivText({ text: 'Record Payment', font_size: 12, font_weight: 'bold', text_color: '#FFFFFF', text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
      ],
    }),
  ],
})

const loansOutView = new DivGallery({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  paddings: { top: 8, bottom: 12, left: 12, right: 12 },
  items: [listBlock('chama.loans_out_json', loanRowCard, 10, 'No loans issued to members')],
})

const loansInView = new DivGallery({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  paddings: { top: 8, bottom: 12, left: 12, right: 12 },
  items: [listBlock('chama.loans_in_json', loanRowCard, 10, 'No external or member borrowings')],
})

export const loansCard = divCard({}, {
  log_id: 'chama_loans_card',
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
                'Loan Register',
                expression('Out: @{chama.currency} @{chama.loans_out_outstanding} • In: @{chama.currency} @{chama.loans_in_outstanding}'),
                container({
                  width: { type: 'wrap_content' },
                  background: [new DivSolidBackground({ color: '#059669' })],
                  border: { corner_radius: 10 },
                  paddings: { left: 12, right: 12, top: 8, bottom: 8 },
                  actions: [
                    setVar('nl_dir', 'chama.form_loan_dir', expression('@{chama.loan_tab}')),
                    setVar('nl_mid', 'chama.form_loan_member_id', ''),
                    setVar('nl_party', 'chama.form_loan_party', ''),
                    setVar('nl_prin', 'chama.form_loan_principal', ''),
                    setVar('nl_rate', 'chama.form_loan_rate', expression('@{toString(chama.default_interest_rate)}')),
                    setVar('nl_due', 'chama.form_loan_due', ''),
                    setVar('nl_due_lbl', 'chama.form_loan_due_label', ''),
                    setVar('nl_ref', 'chama.form_loan_ref', ''),
                    setVar('nl_open', 'chama.show_loan_modal', 'open'),
                  ],
                  items: [new DivText({ text: '+ New Loan', font_size: 12, font_weight: 'bold', text_color: '#FFFFFF' })],
                }),
              ),
              container({
                orientation: 'horizontal',
                width: matchParent(),
                paddings: { top: 10, bottom: 6, left: 12, right: 12 },
                items: [
                  filterPill('lt', 'chama.loan_tab', 'Loans Out (Members)', 'out'),
                  container({ width: { type: 'fixed', value: 8 } }),
                  filterPill('lt', 'chama.loan_tab', 'Loans In (Borrowed)', 'in'),
                ],
              }),
              container({
                orientation: 'vertical',
                width: matchParent(),
                height: weighted(1),
                items: [
                  new DivState({
                    id: 'loans_state_view',
                    width: matchParent(),
                    height: matchParent(),
                    state_id_variable: 'chama.loan_tab',
                    default_state_id: 'out',
                    states: [
                      { state_id: 'out', div: loansOutView },
                      { state_id: 'in', div: loansInView },
                    ],
                  }),
                ],
              }),
            ],
          }),
          newLoanModalLayer,
          repayModalLayer,
        ],
      }),
    },
  ],
})