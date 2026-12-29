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
} from '@divkitframework/jsonbuilder'
import { navPush } from '../../../core/kit/actions.ts'
import { memberStatementSummaryQuery, membersListQuery, membersSearchQuery, transactionsListQuery } from '../queries.ts'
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
import { searchInput } from '../../../core/kit/custom.ts'
import { scrollPanel } from '../../../core/kit/div.ts'

const variables = [
  new StringVariable({ name: 'chama.mem_filter', value: 'All' }),
  new StringVariable({ name: 'chama.mem_search', value: '' }),
  new StringVariable({ name: 'chama.members_json', value: '[]' }),
  new NumberVariable({ name: 'chama.members_count', value: 0 }),
  new StringVariable({ name: 'chama.show_member_modal', value: 'closed' }),
  new StringVariable({ name: 'chama.edit_mem_id', value: '' }),
  new StringVariable({ name: 'chama.form_mem_no', value: '' }),
  new StringVariable({ name: 'chama.form_mem_name', value: '' }),
  new StringVariable({ name: 'chama.form_mem_phone', value: '' }),
  new StringVariable({ name: 'chama.form_mem_join', value: '' }),
  new StringVariable({ name: 'chama.form_mem_join_label', value: '' }),
  new StringVariable({ name: 'chama.form_mem_pos', value: '6' }),
  new StringVariable({ name: 'chama.form_mem_status', value: 'active' }),
  new StringVariable({ name: 'chama.form_mem_role', value: 'member' }),
  new StringVariable({ name: 'chama.mem_save_errors', value: '' }),
  // Selected member for statement sub-page
  new StringVariable({ name: 'chama.stmt_member_id', value: '' }),
  new StringVariable({ name: 'chama.stmt_member_name', value: '' }),
  new StringVariable({ name: 'chama.stmt_member_no', value: '' }),
  new StringVariable({ name: 'chama.stmt_member_status', value: 'active' }),
  new NumberVariable({ name: 'chama.stmt_contrib', value: 0 }),
  new NumberVariable({ name: 'chama.stmt_payouts', value: 0 }),
  new NumberVariable({ name: 'chama.stmt_loans', value: 0 }),
  new NumberVariable({ name: 'chama.stmt_repay', value: 0 }),
  new NumberVariable({ name: 'chama.stmt_fines', value: 0 }),
  new NumberVariable({ name: 'chama.stmt_balance', value: 0 }),
  new StringVariable({ name: 'chama.stmt_tx_json', value: '[]' }),
]

const memQueryAction = (logId: string) => ({
  log_id: logId,
  url: 'local-db://op/db.query',
  payload: {
    ...membersSearchQuery('@{chama.mem_search}'),
    output: { _json: 'chama.members_json', _count: 'chama.members_count' },
  },
})

const memSearchActions = (logId: string) => [
  setVar(`sync_${logId}`, 'chama.mem_search', expression('@{chama.mem_search}')),
  memQueryAction(logId),
]

const memberRowCard = container({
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
      actions: [
        setVar('stmt_set_id', 'chama.stmt_member_id', expression('@{item.id}')),
        setVar('stmt_set_name', 'chama.stmt_member_name', expression('@{item.name}')),
        setVar('stmt_set_no', 'chama.stmt_member_no', expression('@{item.member_no}')),
        setVar('stmt_set_st', 'chama.stmt_member_status', expression('@{item.status}')),
        {
          log_id: 'stmt_load_summary',
          url: 'local-db://op/db.query',
          payload: {
            ...memberStatementSummaryQuery('@{item.id}'),
            output: {
              contributions: 'chama.stmt_contrib',
              payouts: 'chama.stmt_payouts',
              loans_out: 'chama.stmt_loans',
              repayments: 'chama.stmt_repay',
              fines: 'chama.stmt_fines',
              net_balance: 'chama.stmt_balance',
            },
          },
        },
        {
          log_id: 'stmt_load_tx',
          url: 'local-db://op/db.query',
          payload: {
            ...transactionsListQuery(undefined, '@{item.id}', 50),
            output: { _json: 'chama.stmt_tx_json' },
          },
        },
        navPush('chama_member_statement'),
      ],
      items: [
        container({
          width: { type: 'fixed', value: 38 },
          height: { type: 'fixed', value: 38 },
          background: [new DivSolidBackground({ color: '#ECFDF5' })],
          border: { corner_radius: 19 },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          margins: { right: 10 },
          items: [
            new DivText({
              text: expression('#@{toInteger(item.rotation_position)}'),
              font_size: 13,
              font_weight: 'bold',
              text_color: '#065F46',
              text_alignment_horizontal: 'center',
            }),
          ],
        }),
        container({
          orientation: 'vertical',
          width: weighted(1),
          margins: { right: 8 },
          items: [
            new DivText({ text: expression('@{item.name}'), font_size: 14, font_weight: 'bold', text_color: '#0F172A', max_lines: 1 }),
            new DivText({ text: expression('@{item.member_no} • @{item.role} • @{item.phone}'), font_size: 11, text_color: '#64748B', margins: { top: 2 }, max_lines: 1 }),
          ],
        }),
        statusBadge(
          expression("@{item.status == 'active' ? 'ACTIVE' : (item.status == 'suspended' ? 'SUSPENDED' : 'INACTIVE')}"),
          expression("@{item.status == 'active' ? '#DCFCE7' : (item.status == 'suspended' ? '#FEE2E2' : '#F1F5F9')}"),
          expression("@{item.status == 'active' ? '#15803D' : (item.status == 'suspended' ? '#DC2626' : '#64748B')}"),
        ),
      ],
    }),
    container({ width: matchParent(), height: { type: 'fixed', value: 1 }, background: [new DivSolidBackground({ color: '#F1F5F9' })], margins: { top: 10, bottom: 8 } }),
    container({
      orientation: 'horizontal',
      width: matchParent(),
      content_alignment_vertical: 'center',
      items: [
        new DivText({ text: expression(`Joined @{${rowDayExpr('join_date')}} • Tap for statement`), font_size: 11, text_color: '#64748B', width: weighted(1) }),
        container({
          width: { type: 'wrap_content' },
          background: [new DivSolidBackground({ color: '#EFF6FF' })],
          border: { corner_radius: 6 },
          paddings: { left: 10, right: 10, top: 5, bottom: 5 },
          actions: [
            setVar('ed_m_id', 'chama.edit_mem_id', expression('@{item.id}')),
            setVar('ed_m_no', 'chama.form_mem_no', expression('@{item.member_no}')),
            setVar('ed_m_name', 'chama.form_mem_name', expression('@{item.name}')),
            setVar('ed_m_phone', 'chama.form_mem_phone', expression('@{item.phone}')),
            setVar('ed_m_join', 'chama.form_mem_join', expression('@{item.join_date}')),
            setVar('ed_m_join_lbl', 'chama.form_mem_join_label', expression(`@{${rowDayExpr('join_date')}}`)),
            setVar('ed_m_pos', 'chama.form_mem_pos', expression('@{toString(toInteger(item.rotation_position))}')),
            setVar('ed_m_st', 'chama.form_mem_status', expression('@{item.status}')),
            setVar('ed_m_role', 'chama.form_mem_role', expression('@{item.role}')),
            setVar('ed_m_err', 'chama.mem_save_errors', ''),
            setVar('ed_m_open', 'chama.show_member_modal', 'open'),
          ],
          items: [new DivText({ text: 'Edit', font_size: 11, font_weight: 'bold', text_color: '#2563EB' })],
        }),
      ],
    }),
  ],
})

const memberModalLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{chama.show_member_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [{ log_id: 'mem_scrim_noop', url: 'app://noop' }],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 18, left: 16, right: 16 },
      actions: [{ log_id: 'mem_panel_noop', url: 'app://noop' }],
      items: [
        new DivText({
          text: expression("@{chama.edit_mem_id == '' ? 'Add Club Member' : 'Edit Member'}"),
          font_size: 17,
          font_weight: 'bold',
          text_color: '#0F172A',
          margins: { bottom: 12 },
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'MEMBER NO.', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 4 } }),
                formInput('in_mem_no', 'chama.form_mem_no', 'CHM-006'),
              ],
            }),
            container({ width: { type: 'fixed', value: 8 } }),
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'ROTATION POS.', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 4 } }),
                formInput('in_mem_pos', 'chama.form_mem_pos', '6', 'number'),
              ],
            }),
          ],
        }),
        new DivText({ text: 'FULL NAME', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 10, bottom: 4 } }),
        formInput('in_mem_name', 'chama.form_mem_name', 'e.g. Samuel Mwangi'),
        new DivText({ text: 'PHONE', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 10, bottom: 4 } }),
        formInput('in_mem_phone', 'chama.form_mem_phone', '+254 7...', 'phone'),
        new DivText({ text: 'STATUS', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 10, bottom: 4 } }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            filterPill('mem_st', 'chama.form_mem_status', 'Active', 'active'),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('mem_st', 'chama.form_mem_status', 'Inactive', 'inactive'),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('mem_st', 'chama.form_mem_status', 'Suspended', 'suspended'),
          ],
        }),
        new DivText({
          text: expression('@{chama.mem_save_errors}'),
          font_size: 11,
          text_color: '#DC2626',
          margins: { top: 8 },
          visibility: expression("@{chama.mem_save_errors != '' && chama.mem_save_errors != '{}' ? 'visible' : 'gone'}"),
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
              actions: [setVar('close_mem_modal', 'chama.show_member_modal', 'closed')],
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
                setVar('sync_m_no', 'chama.form_mem_no', expression('@{chama.form_mem_no}')),
                setVar('sync_m_name', 'chama.form_mem_name', expression('@{chama.form_mem_name}')),
                setVar('sync_m_phone', 'chama.form_mem_phone', expression('@{chama.form_mem_phone}')),
                setVar('sync_m_pos', 'chama.form_mem_pos', expression('@{chama.form_mem_pos}')),
                {
                  log_id: 'upsert_member',
                  url: 'local-db://op/db.upsert',
                  payload: {
                    collection: 'members',
                    id: '@{chama.edit_mem_id}',
                    data: {
                      group_id: 'grp_default',
                      member_no: '@{chama.form_mem_no}',
                      name: '@{chama.form_mem_name}',
                      phone: '@{chama.form_mem_phone}',
                      join_date: "@{chama.form_mem_join != '' ? chama.form_mem_join : format_date(now(), 'yyyy-MM-dd')}",
                      join_date_label: "@{chama.form_mem_join_label != '' ? chama.form_mem_join_label : format_date(now(), 'dd MMM yyyy')}",
                      status: '@{chama.form_mem_status}',
                      rotation_position: '@{toInteger(chama.form_mem_pos)}',
                      role: '@{chama.form_mem_role}',
                    },
                    output: { errors_json: 'chama.mem_save_errors' },
                  },
                },
                auditAction(
                  'aud_save_member',
                  'UPSERT_MEMBER',
                  'member',
                  '@{chama.form_mem_no}',
                  "@{chama.form_mem_name + ' (' + chama.form_mem_status + ')'}",
                ),
                ...refreshAllActionSet('mem_saved'),
                setVar('close_mem_saved', 'chama.show_member_modal', expression("@{chama.form_mem_name != '' && chama.form_mem_no != '' ? 'closed' : 'open'}")),
              ],
              items: [new DivText({ text: 'Save Member', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
      ],
    }),
  ],
})

export const membersCard = divCard({}, {
  log_id: 'chama_members_card',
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
                'Members',
                expression('@{toInteger(chama.members_count)} registered • Rotation & statements'),
                container({
                  width: { type: 'wrap_content' },
                  background: [new DivSolidBackground({ color: '#059669' })],
                  border: { corner_radius: 10 },
                  paddings: { left: 12, right: 12, top: 8, bottom: 8 },
                  actions: [
                    setVar('new_m_id', 'chama.edit_mem_id', ''),
                    setVar('new_m_no', 'chama.form_mem_no', ''),
                    setVar('new_m_name', 'chama.form_mem_name', ''),
                    setVar('new_m_phone', 'chama.form_mem_phone', ''),
                    setVar('new_m_join', 'chama.form_mem_join', ''),
                    setVar('new_m_join_lbl', 'chama.form_mem_join_label', ''),
                    setVar('new_m_pos', 'chama.form_mem_pos', expression('@{toString(toInteger(chama.members_count) + 1)}')),
                    setVar('new_m_st', 'chama.form_mem_status', 'active'),
                    setVar('new_m_role', 'chama.form_mem_role', 'member'),
                    setVar('new_m_err', 'chama.mem_save_errors', ''),
                    setVar('new_m_open', 'chama.show_member_modal', 'open'),
                  ],
                  items: [new DivText({ text: '+ Add', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF' })],
                }),
              ),
              new DivGallery({
                orientation: 'vertical',
                width: matchParent(),
                height: weighted(1),
                paddings: { top: 12, bottom: 12, left: 12, right: 12 },
                items: [
                  container({
                    orientation: 'horizontal',
                    width: matchParent(),
                    margins: { bottom: 10 },
                    items: [
                      filterPill('mf', 'chama.mem_filter', 'All', 'All', {
                        log_id: 'mf_q_all',
                        url: 'local-db://op/db.query',
                        payload: { ...membersListQuery(), output: { _json: 'chama.members_json', _count: 'chama.members_count' } },
                      }),
                      container({ width: { type: 'fixed', value: 6 } }),
                      filterPill('mf', 'chama.mem_filter', 'Active', 'Active', {
                        log_id: 'mf_q_act',
                        url: 'local-db://op/db.query',
                        payload: { ...membersListQuery('active'), output: { _json: 'chama.members_json', _count: 'chama.members_count' } },
                      }),
                      container({ width: { type: 'fixed', value: 6 } }),
                      filterPill('mf', 'chama.mem_filter', 'Inactive', 'Inactive', {
                        log_id: 'mf_q_inact',
                        url: 'local-db://op/db.query',
                        payload: { ...membersListQuery('inactive'), output: { _json: 'chama.members_json', _count: 'chama.members_count' } },
                      }),
                    ],
                  }),
                  container({
                    orientation: 'horizontal',
                    width: matchParent(),
                    margins: { bottom: 12 },
                    content_alignment_vertical: 'center',
                    items: [
                      searchInput({
                        variable: 'chama.mem_search',
                        placeholder: 'Search members',
                        debounceMs: 300,
                        on_search: [memQueryAction('ms_typed')],
                        on_clear: [memQueryAction('ms_clear')],
                        id: 'mem_search_in',
                        width: weighted(1),
                      }),
                      container({
                        width: { type: 'wrap_content' },
                        height: { type: 'fixed', value: 40 },
                        margins: { left: 8 },
                        paddings: { left: 14, right: 14 },
                        background: [new DivSolidBackground({ color: '#0F172A' })],
                        border: { corner_radius: 10 },
                        content_alignment_horizontal: 'center',
                        content_alignment_vertical: 'center',
                        actions: memSearchActions('ms_tap'),
                        items: [new DivText({ text: 'Find', font_size: 12, font_weight: 'bold', text_color: '#FFFFFF' })],
                      }),
                    ],
                  }),
                  listBlock('chama.members_json', memberRowCard, 10, 'No members match this filter'),
                ],
              }),
            ],
          }),
          memberModalLayer,
        ],
      }),
    },
  ],
})