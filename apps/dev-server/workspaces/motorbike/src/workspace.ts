import { nav } from '../../core/divkit/nav.ts'
import type { ToolCatalog, WorkspaceDefinition, WorkspaceMeta } from '../../core/types.ts'
import { earningsCard } from './cards/earnings-card.ts'
import { expensesCard } from './cards/expenses-card.ts'
import { homeCard } from './cards/home-card.ts'
import { refreshExpensesActions, refreshRouteListsActions, refreshTripsActions } from './cards/shared.ts'
import { tripCard } from './cards/trip-card.ts'
import { expenses, routes, trips } from './collections.ts'
import { topOneRouteQuery } from './queries.ts'

const body = (c: any) => c.card.states[0].div

/** Every `user.*` the four cards read, deduped by name; the hub declares them all. */
const declarations = (...cards: any[]) => {
  const byName = new Map<string, any>()
  for (const c of cards) {
    for (const v of c.card.variables as any[]) byName.set(v.name, v)
  }
  return [...byName.values()]
}

const pages = [
  { id: 'home', div: body(homeCard) },
  { id: 'trip', div: body(tripCard) },
  { id: 'history', div: body(earningsCard) },
  { id: 'expenses', div: body(expensesCard) },
]

/** Startup: pre-select the most-used route so Trip opens with a valid fare and label. */
const preselectTopRoute = {
  log_id: 'seed_top_route',
  url: 'local-db://op/db.query',
  payload: {
    ...topOneRouteQuery(),
    output: {
      id: 'user.trip_route_id',
      label: 'user.trip_route_label',
      use_count: 'user.trip_route_uses',
      last_fare: 'user.trip_fare',
    },
  },
}

const seedOps = [
  ...refreshRouteListsActions('seed'),
  preselectTopRoute,
  ...refreshTripsActions('seed'),
  ...refreshExpensesActions('seed'),
]

const root = nav({
  initial: 'home',
  style: {
    background_color: '#FFFFFF',
    tab_active_color: '#059669',
    tab_inactive_color: '#64748B',
    tab_indicator_color: '#ECFDF5',
    tab_bar_elevation: 0,
    tab_label_size: 11,
  },
  tabs: [
    {
      id: 'home',
      label: 'Home',
      icon: 'home',
      actions: [
        ...refreshRouteListsActions('tab_home'),
        ...refreshTripsActions('tab_home'),
        ...refreshExpensesActions('tab_home'),
      ],
    },
    {
      id: 'trip',
      label: 'Trip',
      icon: 'navigation',
      actions: refreshRouteListsActions('tab_trip'),
    },
    {
      id: 'history',
      label: 'Earnings',
      icon: 'wallet',
      actions: [...refreshTripsActions('tab_hist'), ...refreshExpensesActions('tab_hist')],
    },
    {
      id: 'expenses',
      label: 'Expenses',
      icon: 'fuel',
      actions: [...refreshExpensesActions('tab_exp'), ...refreshTripsActions('tab_exp')],
    },
  ],
  cards: pages,
})

const hub = {
  card: {
    log_id: 'sdui_boda_driver_app',
    variables: declarations(homeCard, tripCard, earningsCard, expensesCard),
    seed_ops: seedOps,
    states: [{ state_id: 0, div: root }],
  },
}

const catalog: ToolCatalog = {
  title: 'BODA BODA',
  subtitle: 'Driver shift, routes, earnings and expenses',
  entries: [
    { file: 'home', label: 'Home', icon: 'home', accent_color: '#059669', subtitle: 'Daily overview' },
    { file: 'trip', label: 'Trip', icon: 'navigation', accent_color: '#059669', subtitle: 'Log ride and top routes' },
    { file: 'history', label: 'Earnings', icon: 'wallet', accent_color: '#059669', subtitle: 'Trip ledger and split' },
    { file: 'expenses', label: 'Expenses', icon: 'fuel', accent_color: '#D97706', subtitle: 'Fuel and maintenance' },
  ],
}

const meta: WorkspaceMeta = {
  title: 'BODA BODA',
  subtitle: 'Driver shift, routes and expenses',
  terminal: 'BODA-001',
  accent: '#059669',
  mode: 'HYBRID',
  capabilities: ['haptics', 'clipboard'],
  tools: { hapticVibration: true, clipboardAccess: true, offlinePageCaching: true },
  version: { major: 1, minor: 2, patch: 0 },
  unread: 0,
}

export const motorbike: WorkspaceDefinition = {
  slug: 'motorbike',
  manifestId: 'motorbike',
  meta,
  hub: hub as WorkspaceDefinition['hub'],
  cards: pages.map((page) => ({ name: page.id, card: page.div as any })),
  catalog,
  collections: [routes, trips, expenses].map((collection) => ({
    file: `${collection.name}.json`,
    json: collection,
  })),
  targets: { android: true, channels: ['dev', 'prod'] },
}
