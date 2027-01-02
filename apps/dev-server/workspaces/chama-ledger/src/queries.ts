import { add, agg, fn, lit, query, ref, type Accessor, type Row } from '@apex/query'
import {
  AuditLogs,
  Cycles,
  Groups,
  LoanRepayments,
  Loans,
  Members,
  Transactions,
} from './collections.ts'

export const groupGetQuery = () => ({
  ...query(Groups)
    .select((g) => ({
      id: g.id,
      name: g.name,
      currency: g.currency,
      contribution_amount: g.contribution_amount,
      frequency: g.frequency,
      start_date: g.start_date,
      default_interest_rate: g.default_interest_rate,
      rotation_rule: g.rotation_rule,
      require_auth: g.require_auth,
      status: g.status,
    }))
    .limit(1)
    .toJSON(),
  single: true,
})

const memberRow = (m: Accessor<Row<typeof Members>>) => ({
  id: m.id,
  member_no: m.member_no,
  name: m.name,
  phone: m.phone,
  join_date: m.join_date,
  join_date_label: m.join_date_label,
  status: m.status,
  rotation_position: m.rotation_position,
  role: m.role,
})

export const membersListQuery = (status?: 'active' | 'inactive' | 'suspended') => {
  const q = query(Members).select(memberRow)
  if (status) q.filter((m) => m.status.eq(status))
  return q.orderBy((m) => m.rotation_position.asc(), (m) => m.member_no.asc()).limit(100).toJSON()
}

export const membersSearchQuery = (term: string) =>
  query(Members)
    .select(memberRow)
    .filter((m) => m.name.contains(term).or(m.member_no.contains(term)).or(m.phone.contains(term)))
    .orderBy((m) => m.rotation_position.asc())
    .limit(100)
    .toJSON()

/** The rotation, newest cycle first: the register reads top-down from the cycle being run. */
export const cyclesListQuery = () =>
  query(Cycles)
    .select((c) => ({
      id: c.id,
      cycle_no: c.cycle_no,
      label: c.label,
      recipient_member_id: c.recipient_member_id,
      recipient_name: c.recipient_name,
      due_date: c.due_date,
      due_date_label: c.due_date_label,
      expected_amount: c.expected_amount,
      status: c.status,
      payout_transaction_id: c.payout_transaction_id,
      paid_date: c.paid_date,
    }))
    .orderBy((c) => c.cycle_no.desc())
    .limit(50)
    .toJSON()

/**
 * One contributions-grid column: the `offset`-th newest cycle, so column 1 is the latest cycle
 * and older cycles follow. The card binds `offset` 0..n-1 to a column each.
 */
export const gridCycleColumnQuery = (offset: number) => ({
  ...query(Cycles)
    // `cycle_no` is selected because the preview sorts the projected row: an unselected
    // ordering key would leave every column on the store's default order.
    .select((c) => ({ id: c.id, cycle_no: c.cycle_no, label: c.label, status: c.status }))
    .orderBy((c) => c.cycle_no.desc())
    .limit(1)
    .offset(offset)
    .toJSON(),
  // One column reads one cycle: `single` is what makes the output mapping scalar.
  single: true,
})

/**
 * The contribution a member already posted for one cycle, or no row at all.
 *
 * A grid cell opens the form filled from this: a paid cell must show its amount, day, reference
 * and receipt instead of an empty form that invites a second, duplicate contribution. The form
 * then records through `db.upsert`, so editing re-writes the same row.
 */
export const contributionForCellQuery = (cycleId: string, memberId: string) => ({
  ...query(Transactions)
    .select((t) => ({
      id: t.id,
      amount: t.amount,
      date: t.date,
      date_label: t.date_label,
      reference: t.reference,
      notes: t.notes,
      attachment_url: t.attachment_url,
      party_name: t.party_name,
    }))
    .filter((t) =>
      t.cycle_id.eq(cycleId).and(t.member_id.eq(memberId)).and(t.type.eq('Contribution')).and(t.status.eq('posted')),
    )
    .orderBy((t) => t.date.desc())
    .limit(1)
    .toJSON(),
  single: true,
})

/**
 * Every posted contribution keyed `cycle_id:member_id`, which is what a grid cell tests. One
 * query for the whole grid: a cell is paid when its key is in this list.
 */
export const gridPaidRowsQuery = () =>
  query(Transactions)
    .select((t) => ({
      cycle_member: fn('concat', t.cycle_id, lit(':'), t.member_id),
      amount: t.amount,
    }))
    .filter((t) => t.type.eq('Contribution').and(t.status.eq('posted')))
    .limit(500)
    .toJSON()

/** Active members with no posted Contribution for the given cycle. */
export const cycleDefaultersQuery = (cycleId: string) => {
  const paid = query(Transactions)
    .select((t) => ({ member_id: t.member_id }))
    .filter((t) =>
      t.type.eq('Contribution').and(t.status.eq('posted')).and(t.cycle_id.eq(cycleId)),
    )
  return query(Members)
    .with('paid_in_cycle', paid)
    .select(memberRow)
    .filter((m) => m.status.eq('active').and(m.id.nin(ref('paid_in_cycle'))))
    .orderBy((m) => m.rotation_position.asc())
    .limit(100)
    .toJSON()
}

const txRow = (t: Accessor<Row<typeof Transactions>>) => ({
  id: t.id,
  date: t.date,
  date_label: t.date_label,
  type: t.type,
  direction: t.direction,
  member_id: t.member_id,
  party_name: t.party_name,
  cycle_id: t.cycle_id,
  cycle_label: t.cycle_label,
  loan_id: t.loan_id,
  amount: t.amount,
  reference: t.reference,
  notes: t.notes,
  attachment_url: t.attachment_url,
  created_by: t.created_by,
  created_at: t.created_at,
  reverses_transaction_id: t.reverses_transaction_id,
  reversed_by_transaction_id: t.reversed_by_transaction_id,
  status: t.status,
})

export const transactionsListQuery = (typeFilter?: string, memberId?: string, limit = 100) => {
  const q = query(Transactions).select(txRow)
  if (typeFilter && memberId) {
    q.filter((t) => t.type.eq(typeFilter as any).and(t.member_id.eq(memberId)))
  } else if (typeFilter) {
    q.filter((t) => t.type.eq(typeFilter as any))
  } else if (memberId) {
    q.filter((t) => t.member_id.eq(memberId))
  }
  return q.orderBy((t) => t.date.desc(), (t) => t.created_at.desc()).limit(limit).toJSON()
}

export const transactionsSearchQuery = (term: string) =>
  query(Transactions)
    .select(txRow)
    .filter((t) =>
      t.party_name.contains(term).or(t.reference.contains(term)).or(t.notes.contains(term)),
    )
    .orderBy((t) => t.date.desc(), (t) => t.created_at.desc())
    .limit(100)
    .toJSON()

/**
 * Loans list with derived `paid_amount` and `outstanding` from `loan_repayments`,
 * using `unionAll` so loans with 0 repayments and loans with repayments both resolve.
 */
export const loansListQuery = (direction: 'out' | 'in') => ({
  queries: {
    repay_totals: {
      collection: 'loan_repayments',
      filter: { status: { $ne: 'reversed' } },
      groupBy: ['loan_id'],
      aggregate: { total_paid: { $sum: 'amount' } },
    },
  },
  unionAll: [
    {
      collection: 'loans',
      filter: { direction: { $eq: direction } },
      join: {
        collection: 'repay_totals',
        on: { 'loans.id': { $ref: 'repay_totals.loan_id' } },
      },
      select: {
        id: 'id',
        direction: 'direction',
        member_id: 'member_id',
        party_name: 'party_name',
        due_date_label: 'due_date_label',
        principal: 'principal',
        interest_rate: 'interest_rate',
        interest_charged: 'interest_charged',
        start_date: 'start_date',
        due_date: 'due_date',
        status: 'status',
        paid_amount: 'repay_totals.total_paid',
        outstanding: {
          $round: [
            {
              $sub: [
                { $add: ['principal', 'interest_charged'] },
                'repay_totals.total_paid',
              ],
            },
            2,
          ],
        },
      },
    },
    {
      collection: 'loans',
      filter: {
        $and: [
          { direction: { $eq: direction } },
          { id: { $nin: { '@ref': 'repay_totals' } } },
        ],
      },
      select: {
        id: 'id',
        direction: 'direction',
        member_id: 'member_id',
        party_name: 'party_name',
        due_date_label: 'due_date_label',
        principal: 'principal',
        interest_rate: 'interest_rate',
        interest_charged: 'interest_charged',
        start_date: 'start_date',
        due_date: 'due_date',
        status: 'status',
        paid_amount: 0,
        outstanding: { $round: [{ $add: ['principal', 'interest_charged'] }, 2] },
      },
    },
  ],
  orderBy: [{ status: 'asc' }, { due_date: 'asc' }],
  limit: 100,
})

export const loanRepaymentsQuery = (loanIdExpr: string) =>
  query(LoanRepayments)
    .select((r) => ({
      id: r.id,
      loan_id: r.loan_id,
      date: r.date,
      amount: r.amount,
      principal_portion: r.principal_portion,
      interest_portion: r.interest_portion,
      reference: r.reference,
      notes: r.notes,
      status: r.status,
    }))
    .filter((r) => r.loan_id.eq(loanIdExpr))
    .orderBy((r) => r.date.desc())
    .limit(50)
    .toJSON()

/** Scalar summary for one loan, derived from `loan_repayments`. */
export const loanBalanceSummaryQuery = (loanIdExpr: string) => ({
  queries: {
    anchor: { '@values': { columns: ['k'], rows: [['loan']] } },
    loan_row: {
      collection: 'loans',
      filter: { id: { $eq: loanIdExpr } },
      select: {
        total_due: { $add: ['principal', 'interest_charged'] },
      },
    },
    repay_sum: {
      collection: 'loan_repayments',
      filter: {
        $and: [{ loan_id: { $eq: loanIdExpr } }, { status: { $ne: 'reversed' } }],
      },
      groupBy: ['loan_id'],
      aggregate: {
        principal_repaid: { $sum: 'principal_portion' },
        interest_repaid: { $sum: 'interest_portion' },
        total_repaid: { $sum: 'amount' },
      },
    },
  },
  collection: { '@ref': 'anchor' },
  select: {
    principal_repaid: {
      $coalesce: [{ '@query': { collection: { '@ref': 'repay_sum' }, field: 'principal_repaid' } }, 0],
    },
    interest_repaid: {
      $coalesce: [{ '@query': { collection: { '@ref': 'repay_sum' }, field: 'interest_repaid' } }, 0],
    },
    total_repaid: {
      $coalesce: [{ '@query': { collection: { '@ref': 'repay_sum' }, field: 'total_repaid' } }, 0],
    },
    outstanding: {
      $round: [
        {
          $sub: [
            { $coalesce: [{ '@query': { collection: { '@ref': 'loan_row' }, field: 'total_due' } }, 0] },
            { $coalesce: [{ '@query': { collection: { '@ref': 'repay_sum' }, field: 'total_repaid' } }, 0] },
          ],
        },
        2,
      ],
    },
  },
  single: true,
})

/** Derived dashboard metrics calculated strictly from ledger + loan records. */
export const dashboardSummaryQuery = (cycleIdExpr: string) => ({
  queries: {
    anchor: { '@values': { columns: ['k'], rows: [['summary']] } },
    // A grouped query must re-select after `group`, naming the aggregates: a projection
    // written before the group is applied to the grouped row and drops every aggregate, so
    // the correlated `@query` below reads nothing and the tiles render zero.
    cash_by_dir: query(Transactions)
      .group({ by: { direction: (t) => t.direction }, aggregate: { total: agg.sum((t) => t.amount) } })
      .select((g) => ({ direction: g.direction, total: g.total }))
      .toJSON(),
    cycle_contrib: query(Transactions)
      .filter((t) =>
        t.type.eq('Contribution').and(t.status.eq('posted')).and(t.cycle_id.eq(cycleIdExpr)),
      )
      .group({
        by: { cycle_id: (t) => t.cycle_id },
        aggregate: { total: agg.sum((t) => t.amount), cnt: agg.count((t) => t.id) },
      })
      .select((g) => ({ cycle_id: g.cycle_id, total: g.total, cnt: g.cnt }))
      .toJSON(),
    loans_by_dir: query(Loans)
      .group({
        by: { direction: (l) => l.direction },
        aggregate: { total_due: agg.sum((l) => add(l.principal, l.interest_charged)) },
      })
      .select((g) => ({ direction: g.direction, total_due: g.total_due }))
      .toJSON(),
    repay_by_dir: query(LoanRepayments)
      .filter((r) => r.status.ne('reversed'))
      .group({ by: { direction: (r) => r.direction }, aggregate: { total: agg.sum((r) => r.amount) } })
      .select((g) => ({ direction: g.direction, total: g.total }))
      .toJSON(),
    member_counts: query(Members)
      .group({ by: { status: (m) => m.status }, aggregate: { cnt: agg.count((m) => m.id) } })
      .select((g) => ({ status: g.status, cnt: g.cnt }))
      .toJSON(),
    overdue_counts: query(Loans)
      .group({ by: { status: (l) => l.status }, aggregate: { cnt: agg.count((l) => l.id) } })
      .select((g) => ({ status: g.status, cnt: g.cnt }))
      .toJSON(),
    pending_cycles: query(Cycles)
      .group({ by: { status: (c) => c.status }, aggregate: { cnt: agg.count((c) => c.id) } })
      .select((g) => ({ status: g.status, cnt: g.cnt }))
      .toJSON(),
  },
  collection: { '@ref': 'anchor' },
  select: {
    cash_in: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'cash_by_dir' }, field: 'total', filter: { direction: { $eq: 'in' } } } },
        0,
      ],
    },
    cash_out: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'cash_by_dir' }, field: 'total', filter: { direction: { $eq: 'out' } } } },
        0,
      ],
    },
    cash_balance: {
      $round: [
        {
          $sub: [
            {
              $coalesce: [
                { '@query': { collection: { '@ref': 'cash_by_dir' }, field: 'total', filter: { direction: { $eq: 'in' } } } },
                0,
              ],
            },
            {
              $coalesce: [
                { '@query': { collection: { '@ref': 'cash_by_dir' }, field: 'total', filter: { direction: { $eq: 'out' } } } },
                0,
              ],
            },
          ],
        },
        2,
      ],
    },
    cycle_contributions: {
      $coalesce: [{ '@query': { collection: { '@ref': 'cycle_contrib' }, field: 'total' } }, 0],
    },
    cycle_paid_count: {
      $coalesce: [{ '@query': { collection: { '@ref': 'cycle_contrib' }, field: 'cnt' } }, 0],
    },
    loans_out_outstanding: {
      $round: [
        {
          $sub: [
            {
              $coalesce: [
                { '@query': { collection: { '@ref': 'loans_by_dir' }, field: 'total_due', filter: { direction: { $eq: 'out' } } } },
                0,
              ],
            },
            {
              $coalesce: [
                { '@query': { collection: { '@ref': 'repay_by_dir' }, field: 'total', filter: { direction: { $eq: 'out' } } } },
                0,
              ],
            },
          ],
        },
        2,
      ],
    },
    loans_in_outstanding: {
      $round: [
        {
          $sub: [
            {
              $coalesce: [
                { '@query': { collection: { '@ref': 'loans_by_dir' }, field: 'total_due', filter: { direction: { $eq: 'in' } } } },
                0,
              ],
            },
            {
              $coalesce: [
                { '@query': { collection: { '@ref': 'repay_by_dir' }, field: 'total', filter: { direction: { $eq: 'in' } } } },
                0,
              ],
            },
          ],
        },
        2,
      ],
    },
    active_members: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'member_counts' }, field: 'cnt', filter: { status: { $eq: 'active' } } } },
        0,
      ],
    },
    overdue_loans: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'overdue_counts' }, field: 'cnt', filter: { status: { $eq: 'overdue' } } } },
        0,
      ],
    },
    pending_cycles_count: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'pending_cycles' }, field: 'cnt', filter: { status: { $eq: 'pending' } } } },
        0,
      ],
    },
  },
  single: true,
})

/** Derived statement totals for one member, strictly from posted ledger transactions. */
export const memberStatementSummaryQuery = (memberIdExpr: string) => ({
  queries: {
    anchor: { '@values': { columns: ['k'], rows: [['stmt']] } },
    by_type: {
      collection: 'transactions',
      filter: {
        $and: [{ member_id: { $eq: memberIdExpr } }, { status: { $eq: 'posted' } }],
      },
      groupBy: ['type'],
      aggregate: { total: { $sum: 'amount' } },
    },
  },
  collection: { '@ref': 'anchor' },
  select: {
    contributions: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'by_type' }, field: 'total', filter: { type: { $eq: 'Contribution' } } } },
        0,
      ],
    },
    payouts: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'by_type' }, field: 'total', filter: { type: { $eq: 'Payout' } } } },
        0,
      ],
    },
    loans_out: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'by_type' }, field: 'total', filter: { type: { $eq: 'Loan Out' } } } },
        0,
      ],
    },
    repayments: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'by_type' }, field: 'total', filter: { type: { $eq: 'Loan Repayment Received' } } } },
        0,
      ],
    },
    fines: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'by_type' }, field: 'total', filter: { type: { $eq: 'Fine' } } } },
        0,
      ],
    },
    net_balance: {
      $round: [
        {
          $sub: [
            {
              $add: [
                {
                  $coalesce: [
                    { '@query': { collection: { '@ref': 'by_type' }, field: 'total', filter: { type: { $eq: 'Contribution' } } } },
                    0,
                  ],
                },
                {
                  $coalesce: [
                    { '@query': { collection: { '@ref': 'by_type' }, field: 'total', filter: { type: { $eq: 'Loan Repayment Received' } } } },
                    0,
                  ],
                },
              ],
            },
            {
              $add: [
                {
                  $coalesce: [
                    { '@query': { collection: { '@ref': 'by_type' }, field: 'total', filter: { type: { $eq: 'Loan Out' } } } },
                    0,
                  ],
                },
                {
                  $coalesce: [
                    { '@query': { collection: { '@ref': 'by_type' }, field: 'total', filter: { type: { $eq: 'Fine' } } } },
                    0,
                  ],
                },
              ],
            },
          ],
        },
        2,
      ],
    },
  },
  single: true,
})

export const auditLogsListQuery = () =>
  query(AuditLogs)
    .select((a) => ({
      id: a.id,
      actor: a.actor,
      action: a.action,
      entity_type: a.entity_type,
      entity_id: a.entity_id,
      detail: a.detail,
      timestamp: a.timestamp,
    }))
    .orderBy((a) => a.timestamp.desc())
    .limit(50)
    .toJSON()