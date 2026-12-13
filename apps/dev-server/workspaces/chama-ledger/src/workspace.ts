import { nav } from '../../core/divkit/nav.ts'
import type { WorkspaceDefinition, WorkspaceMeta } from '../../core/types.ts'
import { dashboardCard } from './cards/dashboard-card.ts'
import { ledgerCard } from './cards/ledger-card.ts'
import { loansCard } from './cards/loans-card.ts'
import { membersCard } from './cards/members-card.ts'
import { registerCard } from './cards/register-card.ts'
import { refreshAllActionSet } from './cards/shared.ts'
import { memberStatementCard, reportsCard, settingsCard } from './cards/subpages.ts'
import {
  auditLogs,
  cycles,
  groups,
  loanRepayments,
  loans,
  members,
  transactions,
} from './collections.ts'

const body = (card: any) => card.card.states[0].div

const declarations = (...cards: any[]) => {
  const byName = new Map<string, any>()
  for (const card of cards) {
    for (const variable of card.card.variables as any[]) byName.set(variable.name, variable)
  }
  return [...byName.values()]
}

const pages = [
  { id: 'chama_dashboard', div: body(dashboardCard) },
  { id: 'chama_members', div: body(membersCard) },
  { id: 'chama_register', div: body(registerCard) },
  { id: 'chama_loans', div: body(loansCard) },
  { id: 'chama_ledger', div: body(ledgerCard) },
  { id: 'chama_member_statement', div: body(memberStatementCard) },
  { id: 'chama_reports', div: body(reportsCard) },
  { id: 'chama_settings', div: body(settingsCard) },
]

const seedOps = refreshAllActionSet('seed')

const meta: WorkspaceMeta = {
  title: 'Chama Ledger',
  subtitle: 'Chair cashbook, member ledger & loans',
  terminal: 'CHAIR-001',
  accent: '#064E3B',
  mode: 'HYBRID',
  capabilities: ['biometrics', 'clipboard', 'haptics'],
  tools: {
    hapticVibration: true,
    supervisorBiometricAuth: true,
    clipboardAccess: true,
    offlinePageCaching: true,
  },
  urls: {
    tunnel: 'https://chama-ledger.local/',
    lan: 'http://192.168.1.25:8089',
    updates: { slug: 'chama-ledger' },
  },
  version: { major: 1, minor: 0, patch: 0 },
  unread: 0,
}

const hub = {
  card: {
    log_id: 'chama_hub',
    variables: declarations(
      dashboardCard,
      membersCard,
      registerCard,
      loansCard,
      ledgerCard,
      memberStatementCard,
      reportsCard,
      settingsCard,
    ),
    seed_ops: seedOps,
    states: [
      {
        state_id: 0,
        div: nav({
          initial: 'chama_dashboard',
          tabs: [
            { id: 'chama_dashboard', label: 'Home', icon: 'dashboard', actions: refreshAllActionSet('tab_dash') },
            { id: 'chama_members', label: 'Members', icon: 'group', actions: refreshAllActionSet('tab_mem') },
            { id: 'chama_register', label: 'Register', icon: 'calendar', actions: refreshAllActionSet('tab_reg') },
            { id: 'chama_loans', label: 'Loans', icon: 'wallet', actions: refreshAllActionSet('tab_loans') },
            { id: 'chama_ledger', label: 'Ledger', icon: 'receipt', actions: refreshAllActionSet('tab_ledg') },
          ],
          cards: pages as Array<{ id: string; div: any }>,
        }),
      },
    ],
  },
}

export const chamaLedger: WorkspaceDefinition = {
  slug: 'chama-ledger',
  manifestId: 'chama_ledger',
  meta,
  hub: hub as any,
  cards: pages.map((page) => ({ name: page.id, card: page.div as any })),
  catalog: {
    title: 'Chama Ledger',
    subtitle: 'Append-only chair cashbook, contributions, rotation & loans',
    entries: [
      { file: 'chama_dashboard', label: 'Dashboard', icon: 'dashboard', subtitle: 'Derived cash, dues & alerts' },
      { file: 'chama_members', label: 'Members', icon: 'group', subtitle: 'Roster & rotation order' },
      { file: 'chama_register', label: 'Register & Payouts', icon: 'calendar', subtitle: 'Cycle grid & rotation payouts' },
      { file: 'chama_loans', label: 'Loans', icon: 'wallet', subtitle: 'Loans out, loans in & repayments' },
      { file: 'chama_ledger', label: 'Cashbook Ledger', icon: 'receipt', subtitle: 'Append-only entries & reversals' },
      { file: 'chama_member_statement', label: 'Member Statement', icon: 'person', subtitle: 'Individual equity & history' },
      { file: 'chama_reports', label: 'Reports & Export', icon: 'bar_chart', subtitle: 'CSV, JSON backup & WhatsApp summary' },
      { file: 'chama_settings', label: 'Settings & Audit', icon: 'settings', subtitle: 'Rules, lock & audit trail' },
    ],
  },
  collections: [
    groups,
    members,
    cycles,
    loans,
    loanRepayments,
    transactions,
    auditLogs,
  ].map((collection) => ({
    file: `${collection.name}.json`,
    json: collection,
  })),
  targets: { android: true },
}