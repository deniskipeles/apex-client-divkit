import {
  DivGallery,
  DivImage,
  DivSolidBackground,
  DivText,
  StringVariable,
  divCard,
  expression,
  matchParent,
  weighted,
} from '@divkitframework/jsonbuilder'
import { navPop } from '../../../core/kit/actions.ts'
import {
  auditAction,
  container,
  filterPill,
  formInput,
  icon,
  kpiCard,
  listBlock,
  refreshAllActionSet,
  rowDayExpr,
  setVar,
} from './shared.ts'

const subpageHeader = (titleExpr: any, subtitleExpr: any) =>
  container({
    orientation: 'horizontal',
    width: matchParent(),
    paddings: { top: 26, bottom: 14, left: 14, right: 14 },
    background: [new DivSolidBackground({ color: '#064E3B' })],
    content_alignment_vertical: 'center',
    items: [
      container({
        width: { type: 'fixed', value: 38 },
        height: { type: 'fixed', value: 38 },
        background: [new DivSolidBackground({ color: '#047857' })],
        border: { corner_radius: 10 },
        content_alignment_horizontal: 'center',
        content_alignment_vertical: 'center',
        margins: { right: 10 },
        actions: [navPop()],
        items: [icon('arrow_back', '#FFFFFF', 18)],
      }),
      container({
        orientation: 'vertical',
        width: weighted(1),
        items: [
          new DivText({ text: titleExpr, font_size: 18, font_weight: 'bold', text_color: '#FFFFFF', max_lines: 1 }),
          new DivText({ text: subtitleExpr, font_size: 12, text_color: '#A7F3D0', margins: { top: 2 }, max_lines: 1 }),
        ],
      }),
    ],
  })

// ---------------------------------------------------------------------------
// 1. Member Statement
// ---------------------------------------------------------------------------
const stmtTxRow = container({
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
      items: [
        new DivText({ text: expression('@{item.type}'), font_size: 13, font_weight: 'bold', text_color: '#0F172A' }),
        new DivText({ text: expression(`@{${rowDayExpr('date')}} • Ref @{item.reference}`), font_size: 11, text_color: '#64748B', margins: { top: 2 } }),
      ],
    }),
    new DivText({
      text: expression('@{chama.currency} @{item.amount}'),
      font_size: 13,
      font_weight: 'bold',
      text_color: expression("@{item.direction == 'in' ? '#059669' : '#DC2626'}"),
    }),
  ],
})

export const memberStatementCard = divCard({}, {
  log_id: 'chama_member_statement_card',
  variables: [
    new StringVariable({ name: 'chama.stmt_export_status', value: 'IDLE' }),
    new StringVariable({ name: 'chama.stmt_export_path', value: '' }),
  ],
  states: [
    {
      state_id: 0,
      div: container({
        orientation: 'vertical',
        width: matchParent(),
        height: matchParent(),
        background: [new DivSolidBackground({ color: '#F8FAFC' })],
        items: [
          subpageHeader(
            expression('@{chama.stmt_member_name}'),
            expression('@{chama.stmt_member_no} • Status: @{chama.stmt_member_status}'),
          ),
          new DivGallery({
            orientation: 'vertical',
            width: matchParent(),
            height: weighted(1),
            paddings: { top: 12, bottom: 14, left: 12, right: 12 },
            items: [
              container({
                orientation: 'horizontal',
                width: matchParent(),
                margins: { bottom: 10 },
                items: [
                  kpiCard('CONTRIBUTIONS', expression('@{chama.currency} @{chama.stmt_contrib}'), '#059669', '#059669', '#A7F3D0'),
                  container({ width: { type: 'fixed', value: 8 } }),
                  kpiCard('NET EQUITY', expression('@{chama.currency} @{chama.stmt_balance}'), '#0F172A', '#0F172A'),
                ],
              }),
              container({
                orientation: 'horizontal',
                width: matchParent(),
                margins: { bottom: 12 },
                items: [
                  kpiCard('LOANS TAKEN', expression('@{chama.currency} @{chama.stmt_loans}')),
                  container({ width: { type: 'fixed', value: 8 } }),
                  kpiCard('REPAID', expression('@{chama.currency} @{chama.stmt_repay}')),
                  container({ width: { type: 'fixed', value: 8 } }),
                  kpiCard('FINES', expression('@{chama.currency} @{chama.stmt_fines}')),
                ],
              }),
              container({
                orientation: 'horizontal',
                width: matchParent(),
                margins: { bottom: 12 },
                items: [
                  container({
                    width: weighted(1),
                    height: { type: 'fixed', value: 40 },
                    background: [new DivSolidBackground({ color: '#064E3B' })],
                    border: { corner_radius: 10 },
                    content_alignment_horizontal: 'center',
                    content_alignment_vertical: 'center',
                    margins: { right: 8 },
                    actions: [
                      {
                        log_id: 'export_member_csv',
                        url: 'tools://files/write',
                        payload: {
                          options: {
                            path: 'exports/member_@{chama.stmt_member_no}_statement.csv',
                            content:
                              'Member,Number,Contributions,Payouts,LoansTaken,Repayments,Fines,NetEquity\n' +
                              '@{chama.stmt_member_name},@{chama.stmt_member_no},@{chama.stmt_contrib},@{chama.stmt_payouts},@{chama.stmt_loans},@{chama.stmt_repay},@{chama.stmt_fines},@{chama.stmt_balance}\n',
                          },
                          output: { path: 'chama.stmt_export_path', status: 'chama.stmt_export_status' },
                        },
                      },
                    ],
                    items: [new DivText({ text: 'Export CSV', font_size: 12, font_weight: 'bold', text_color: '#FFFFFF', text_alignment_horizontal: 'center' })],
                  }),
                  container({
                    width: weighted(1),
                    height: { type: 'fixed', value: 40 },
                    background: [new DivSolidBackground({ color: '#EFF6FF' })],
                    border: { corner_radius: 10, stroke: { color: '#BFDBFE', width: 1 } },
                    content_alignment_horizontal: 'center',
                    content_alignment_vertical: 'center',
                    actions: [
                      {
                        log_id: 'copy_member_whatsapp',
                        url: 'tools://clipboard/copy',
                        payload: {
                          options: {
                            op: 'copy',
                            text:
                              '@{chama.group_name} Statement — @{chama.stmt_member_name} (@{chama.stmt_member_no})\n' +
                              'Contributions: @{chama.currency} @{chama.stmt_contrib}\n' +
                              'Payouts: @{chama.currency} @{chama.stmt_payouts}\n' +
                              'Loans: @{chama.currency} @{chama.stmt_loans} | Repaid: @{chama.currency} @{chama.stmt_repay}\n' +
                              'Fines: @{chama.currency} @{chama.stmt_fines}\n' +
                              'Net Equity: @{chama.currency} @{chama.stmt_balance}',
                          },
                          output: { status: 'chama.stmt_export_status' },
                        },
                      },
                    ],
                    items: [new DivText({ text: 'Copy Summary', font_size: 12, font_weight: 'bold', text_color: '#2563EB', text_alignment_horizontal: 'center' })],
                  }),
                ],
              }),
              new DivText({
                text: expression('Export: @{chama.stmt_export_status} @{chama.stmt_export_path}'),
                font_size: 11,
                text_color: '#64748B',
                margins: { bottom: 8 },
                visibility: expression("@{chama.stmt_export_status != 'IDLE' ? 'visible' : 'gone'}"),
              }),
              new DivText({ text: 'MEMBER TRANSACTIONS', font_size: 11, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 8 } }),
              listBlock('chama.stmt_tx_json', stmtTxRow, 8, 'No transactions for this member'),
            ],
          }),
        ],
      }),
    },
  ],
})

// ---------------------------------------------------------------------------
// 2. Reports & Export
// ---------------------------------------------------------------------------
export const reportsCard = divCard({}, {
  log_id: 'chama_reports_card',
  variables: [
    new StringVariable({ name: 'chama.rep_status', value: 'Ready to export CSV / JSON / QR' }),
    new StringVariable({ name: 'chama.rep_file_path', value: '' }),
    new StringVariable({ name: 'chama.rep_qr_uri', value: '' }),
  ],
  states: [
    {
      state_id: 0,
      div: container({
        orientation: 'vertical',
        width: matchParent(),
        height: matchParent(),
        background: [new DivSolidBackground({ color: '#F8FAFC' })],
        items: [
          subpageHeader('Reports & Export', expression('@{chama.rep_status}')),
          new DivGallery({
            orientation: 'vertical',
            width: matchParent(),
            height: weighted(1),
            paddings: { top: 12, bottom: 16, left: 12, right: 12 },
            items: [
              container({
                orientation: 'vertical',
                width: matchParent(),
                background: [new DivSolidBackground({ color: '#FFFFFF' })],
                border: { corner_radius: 14, stroke: { color: '#E2E8F0', width: 1 } },
                paddings: { top: 14, bottom: 14, left: 14, right: 14 },
                margins: { bottom: 12 },
                items: [
                  new DivText({ text: 'GROUP POSITION STATEMENT', font_size: 11, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 8 } }),
                  new DivText({ text: expression('Cash In: @{chama.currency} @{chama.cash_in}'), font_size: 13, text_color: '#059669', font_weight: 'bold' }),
                  new DivText({ text: expression('Cash Out: @{chama.currency} @{chama.cash_out}'), font_size: 13, text_color: '#DC2626', font_weight: 'bold', margins: { top: 4 } }),
                  new DivText({ text: expression('Net Cash Balance: @{chama.currency} @{chama.cash_balance}'), font_size: 15, text_color: '#0F172A', font_weight: 'bold', margins: { top: 6 } }),
                  new DivText({
                    text: expression('Loans Out Due: @{chama.currency} @{chama.loans_out_outstanding} • Loans In Owed: @{chama.currency} @{chama.loans_in_outstanding} • Overdue: @{toInteger(chama.overdue_loans)}'),
                    font_size: 12,
                    text_color: '#475569',
                    margins: { top: 6 },
                    max_lines: 2,
                  }),
                ],
              }),
              container({
                width: matchParent(),
                height: { type: 'fixed', value: 44 },
                background: [new DivSolidBackground({ color: '#064E3B' })],
                border: { corner_radius: 10 },
                content_alignment_horizontal: 'center',
                content_alignment_vertical: 'center',
                margins: { bottom: 8 },
                actions: [
                  {
                    log_id: 'export_cashbook_json',
                    url: 'tools://files/write',
                    payload: {
                      options: {
                        path: 'exports/chama_cashbook_backup.json',
                        content:
                          '{"group":"@{chama.group_name}","currency":"@{chama.currency}",' +
                          '"cash_balance":@{chama.cash_balance},"members":@{chama.members_json},' +
                          '"cycles":@{chama.cycles_json},"transactions":@{chama.tx_json}}',
                      },
                      output: { path: 'chama.rep_file_path', status: 'chama.rep_status' },
                    },
                  },
                ],
                items: [new DivText({ text: 'Export Full JSON Backup (Files)', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', text_alignment_horizontal: 'center' })],
              }),
              container({
                width: matchParent(),
                height: { type: 'fixed', value: 44 },
                background: [new DivSolidBackground({ color: '#0F172A' })],
                border: { corner_radius: 10 },
                content_alignment_horizontal: 'center',
                content_alignment_vertical: 'center',
                margins: { bottom: 8 },
                actions: [
                  {
                    log_id: 'export_summary_csv',
                    url: 'tools://files/write',
                    payload: {
                      options: {
                        path: 'exports/club_summary.csv',
                        content:
                          'Group,Currency,CashIn,CashOut,CashBalance,CycleContrib,LoansOutDue,LoansInOwed,Defaulters\n' +
                          '@{chama.group_name},@{chama.currency},@{chama.cash_in},@{chama.cash_out},@{chama.cash_balance},@{chama.cycle_contributions},@{chama.loans_out_outstanding},@{chama.loans_in_outstanding},@{toInteger(chama.defaulters_count)}\n',
                      },
                      output: { path: 'chama.rep_file_path', status: 'chama.rep_status' },
                    },
                  },
                ],
                items: [new DivText({ text: 'Export Club Summary CSV', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', text_alignment_horizontal: 'center' })],
              }),
              container({
                orientation: 'horizontal',
                width: matchParent(),
                margins: { bottom: 10 },
                items: [
                  container({
                    width: weighted(1),
                    height: { type: 'fixed', value: 42 },
                    background: [new DivSolidBackground({ color: '#EFF6FF' })],
                    border: { corner_radius: 10, stroke: { color: '#BFDBFE', width: 1 } },
                    content_alignment_horizontal: 'center',
                    content_alignment_vertical: 'center',
                    margins: { right: 8 },
                    actions: [
                      {
                        log_id: 'copy_meeting_report',
                        url: 'tools://clipboard/copy',
                        payload: {
                          options: {
                            op: 'copy',
                            text:
                              '@{chama.group_name} Meeting Report\n' +
                              'Cash Balance: @{chama.currency} @{chama.cash_balance}\n' +
                              'Cycle Paid: @{toInteger(chama.cycle_paid_count)} | Behind: @{toInteger(chama.defaulters_count)}\n' +
                              'Loans Out Due: @{chama.currency} @{chama.loans_out_outstanding}\n' +
                              'Loans In Owed: @{chama.currency} @{chama.loans_in_outstanding}',
                          },
                          output: { status: 'chama.rep_status' },
                        },
                      },
                    ],
                    items: [new DivText({ text: 'Copy for WhatsApp', font_size: 12, font_weight: 'bold', text_color: '#2563EB', text_alignment_horizontal: 'center' })],
                  }),
                  container({
                    width: weighted(1),
                    height: { type: 'fixed', value: 42 },
                    background: [new DivSolidBackground({ color: '#F1F5F9' })],
                    border: { corner_radius: 10, stroke: { color: '#CBD5E1', width: 1 } },
                    content_alignment_horizontal: 'center',
                    content_alignment_vertical: 'center',
                    actions: [
                      {
                        log_id: 'gen_report_qr',
                        url: 'tools://code-generate/generate',
                        payload: {
                          options: {
                            content: '@{chama.group_name}|cash=@{chama.cash_balance}|out=@{chama.loans_out_outstanding}|in=@{chama.loans_in_outstanding}',
                            format: 'qr',
                            width: '320',
                            height: '320',
                          },
                          output: { uri: 'chama.rep_qr_uri', status: 'chama.rep_status' },
                        },
                      },
                    ],
                    items: [new DivText({ text: 'Summary QR', font_size: 12, font_weight: 'bold', text_color: '#0F172A', text_alignment_horizontal: 'center' })],
                  }),
                ],
              }),
              new DivText({
                text: expression('Saved file: @{chama.rep_file_path}'),
                font_size: 11,
                text_color: '#059669',
                margins: { bottom: 8 },
                visibility: expression("@{chama.rep_file_path != '' ? 'visible' : 'gone'}"),
              }),
              new DivImage({
                image_url: expression('@{chama.rep_qr_uri}'),
                width: { type: 'fixed', value: 180 },
                height: { type: 'fixed', value: 180 },
                alignment_horizontal: 'center',
                visibility: expression("@{chama.rep_qr_uri != '' ? 'visible' : 'gone'}"),
              }),
            ],
          }),
        ],
      }),
    },
  ],
})

// ---------------------------------------------------------------------------
// 3. Settings & Audit Log
// ---------------------------------------------------------------------------
const auditRow = container({
  orientation: 'vertical',
  width: matchParent(),
  background: [new DivSolidBackground({ color: '#FFFFFF' })],
  border: { corner_radius: 12, stroke: { color: '#E2E8F0', width: 1 } },
  paddings: { top: 10, bottom: 10, left: 12, right: 12 },
  items: [
    new DivText({ text: expression('@{item.action} • @{item.entity_type} #@{item.entity_id}'), font_size: 12, font_weight: 'bold', text_color: '#0F172A' }),
    new DivText({ text: expression('@{item.detail}'), font_size: 11, text_color: '#334155', margins: { top: 2 }, max_lines: 2 }),
    new DivText({ text: expression('@{item.actor} • @{item.timestamp}'), font_size: 10, text_color: '#94A3B8', margins: { top: 2 } }),
  ],
})

export const settingsCard = divCard({}, {
  log_id: 'chama_settings_card',
  variables: [
    new StringVariable({ name: 'chama.set_group_name', value: 'Kilimani Builders Chama' }),
    new StringVariable({ name: 'chama.set_currency', value: 'KES' }),
    new StringVariable({ name: 'chama.set_contrib', value: '2000' }),
    new StringVariable({ name: 'chama.set_rate', value: '10' }),
    new StringVariable({ name: 'chama.set_auth', value: 'off' }),
    new StringVariable({ name: 'chama.set_status', value: 'Club configuration & audit log' }),
    new StringVariable({ name: 'chama.audit_json', value: '[]' }),
    new StringVariable({ name: 'chama.audit_count', value: '0' }),
  ],
  states: [
    {
      state_id: 0,
      div: container({
        orientation: 'vertical',
        width: matchParent(),
        height: matchParent(),
        background: [new DivSolidBackground({ color: '#F8FAFC' })],
        items: [
          subpageHeader('Club Settings & Audit', expression('@{chama.set_status}')),
          new DivGallery({
            orientation: 'vertical',
            width: matchParent(),
            height: weighted(1),
            paddings: { top: 12, bottom: 16, left: 12, right: 12 },
            items: [
              container({
                orientation: 'vertical',
                width: matchParent(),
                background: [new DivSolidBackground({ color: '#FFFFFF' })],
                border: { corner_radius: 14, stroke: { color: '#E2E8F0', width: 1 } },
                paddings: { top: 14, bottom: 14, left: 14, right: 14 },
                margins: { bottom: 14 },
                items: [
                  new DivText({ text: 'GROUP NAME', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 4 } }),
                  formInput('in_set_name', 'chama.set_group_name', 'Club name'),
                  container({
                    orientation: 'horizontal',
                    width: matchParent(),
                    margins: { top: 10 },
                    items: [
                      container({
                        orientation: 'vertical',
                        width: weighted(1),
                        items: [
                          new DivText({ text: 'CURRENCY', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 4 } }),
                          formInput('in_set_cur', 'chama.set_currency', 'KES'),
                        ],
                      }),
                      container({ width: { type: 'fixed', value: 8 } }),
                      container({
                        orientation: 'vertical',
                        width: weighted(1),
                        items: [
                          new DivText({ text: 'CONTRIBUTION', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 4 } }),
                          formInput('in_set_contrib', 'chama.set_contrib', '2000', 'number'),
                        ],
                      }),
                      container({ width: { type: 'fixed', value: 8 } }),
                      container({
                        orientation: 'vertical',
                        width: weighted(1),
                        items: [
                          new DivText({ text: 'LOAN INT. %', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 4 } }),
                          formInput('in_set_rate', 'chama.set_rate', '10', 'number'),
                        ],
                      }),
                    ],
                  }),
                  new DivText({ text: 'REQUIRE CHAIR PIN / BIOMETRIC ON REVERSALS', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 12, bottom: 6 } }),
                  container({
                    orientation: 'horizontal',
                    width: matchParent(),
                    margins: { bottom: 12 },
                    items: [
                      filterPill('sa', 'chama.set_auth', 'Off', 'off'),
                      container({ width: { type: 'fixed', value: 8 } }),
                      filterPill('sa', 'chama.set_auth', 'Require Device Lock', 'on'),
                    ],
                  }),
                  container({
                    width: matchParent(),
                    height: { type: 'fixed', value: 42 },
                    background: [new DivSolidBackground({ color: '#064E3B' })],
                    border: { corner_radius: 10 },
                    content_alignment_horizontal: 'center',
                    content_alignment_vertical: 'center',
                    actions: [
                      setVar('sync_sn', 'chama.set_group_name', expression('@{chama.set_group_name}')),
                      setVar('sync_sc', 'chama.set_currency', expression('@{chama.set_currency}')),
                      setVar('sync_sa', 'chama.set_contrib', expression('@{chama.set_contrib}')),
                      setVar('sync_sr', 'chama.set_rate', expression('@{chama.set_rate}')),
                      {
                        log_id: 'save_group_settings',
                        url: 'local-db://op/db.upsert',
                        payload: {
                          collection: 'groups',
                          id: 'grp_default',
                          data: {
                            name: '@{chama.set_group_name}',
                            currency: '@{chama.set_currency}',
                            contribution_amount: '@{toNumber(chama.set_contrib)}',
                            default_interest_rate: '@{toNumber(chama.set_rate)}',
                            require_auth: '@{chama.set_auth}',
                          },
                        },
                      },
                      auditAction('aud_settings', 'UPDATE_SETTINGS', 'group', 'grp_default', "@{'Updated settings (' + chama.set_currency + ' ' + chama.set_contrib + ')'}"),
                      ...refreshAllActionSet('after_settings'),
                      setVar('set_saved_msg', 'chama.set_status', 'Settings saved'),
                    ],
                    items: [new DivText({ text: 'Save Club Settings', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', text_alignment_horizontal: 'center' })],
                  }),
                ],
              }),
              new DivText({ text: 'AUDIT LOG (APPEND-ONLY)', font_size: 11, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 8 } }),
              listBlock('chama.audit_json', auditRow, 8, 'No audit entries yet'),
            ],
          }),
        ],
      }),
    },
  ],
})