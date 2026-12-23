import { nav } from '../../core/divkit/nav.ts'
import type { WorkspaceDefinition, WorkspaceMeta } from '../../core/types.ts'
import { barbersCard } from './cards/barbers-card.ts'
import { queueCard } from './cards/queue-card.ts'
import { salesCard } from './cards/sales-card.ts'
import { refreshAllActionSet } from './cards/shared.ts'
import { servicesCard } from './cards/services-card.ts'
import { barbers, expenses, services, tickets } from './collections.ts'

const body = (card: any) => card.card.states[0].div

/** The hub owns one `DivVariableController`, so every page's variable is declared once, here. */
const declarations = (...cards: any[]) => {
  const byName = new Map<string, any>()
  for (const card of cards) {
    for (const variable of card.card.variables as any[]) byName.set(variable.name, variable)
  }
  return [...byName.values()]
}

const pages = [
  { id: 'kinyozi_queue', div: body(queueCard) },
  { id: 'kinyozi_services', div: body(servicesCard) },
  { id: 'kinyozi_barbers', div: body(barbersCard) },
  { id: 'kinyozi_sales', div: body(salesCard) },
]

const meta: WorkspaceMeta = {
  title: 'Kinyozi Manager',
  subtitle: 'Queue, services, barbers & sales',
  terminal: 'KNZ-001',
  accent: '#D97706',
  mode: 'HYBRID',
  capabilities: ['clipboard', 'haptics', 'print'],
  tools: {
    hapticVibration: true,
    clipboardAccess: true,
    offlinePageCaching: true,
  },
  urls: {
    tunnel: 'https://kinyozi.local/',
    lan: 'http://192.168.1.30:8089',
    updates: { slug: 'kinyozi-management' },
  },
  version: { major: 1, minor: 0, patch: 0 },
  unread: 0,
}

const hub = {
  card: {
    log_id: 'kinyozi_hub',
    variables: declarations(queueCard, servicesCard, barbersCard, salesCard),
    seed_ops: refreshAllActionSet('seed'),
    states: [
      {
        state_id: 0,
        div: nav({
          initial: 'kinyozi_queue',
          tabs: [
            { id: 'kinyozi_queue', label: 'Queue', icon: 'cut', actions: refreshAllActionSet('tab_queue') },
            { id: 'kinyozi_services', label: 'Services', icon: 'tag', actions: refreshAllActionSet('tab_services') },
            { id: 'kinyozi_barbers', label: 'Barbers', icon: 'group', actions: refreshAllActionSet('tab_barbers') },
            { id: 'kinyozi_sales', label: 'Sales', icon: 'receipt', actions: refreshAllActionSet('tab_sales') },
          ],
          cards: pages as Array<{ id: string; div: any }>,
        }),
      },
    ],
  },
}

export const kinyoziManagement: WorkspaceDefinition = {
  slug: 'kinyozi-management',
  manifestId: 'kinyozi_management',
  meta,
  hub: hub as any,
  cards: pages.map((page) => ({ name: page.id, card: page.div as any })),
  catalog: {
    title: 'Kinyozi Manager',
    subtitle: 'Barbershop queue, cuts, barbers and daily earnings',
    entries: [
      { file: 'kinyozi_queue', label: 'Queue', icon: 'cut', subtitle: 'Walk-ins & active chairs' },
      { file: 'kinyozi_services', label: 'Services', icon: 'tag', subtitle: 'Cuts, shaves & prices' },
      { file: 'kinyozi_barbers', label: 'Barbers', icon: 'group', subtitle: 'Roster & commissions' },
      { file: 'kinyozi_sales', label: 'Sales & Expenses', icon: 'receipt', subtitle: 'Completed cuts & totals' },
    ],
  },
  collections: [services, barbers, tickets, expenses].map((collection) => ({
    file: `${collection.name}.json`,
    json: collection,
  })),
  targets: { android: true, channels: ['dev', 'prod'] },
}
