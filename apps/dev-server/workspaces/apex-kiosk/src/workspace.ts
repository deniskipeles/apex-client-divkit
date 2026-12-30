import { nav } from '../../core/divkit/nav.ts'
import type { WorkspaceDefinition, WorkspaceMeta } from '../../core/types.ts'
import { inventoryCard } from './cards/inventory-card.ts'
import { posCard } from './cards/pos-card.ts'
import { salesHistoryCard, salesLedgerActions, salesTotalsActions } from './cards/sales-history-card.ts'
import { zReportBottomSheet, zReportTimers, zReportVariableTriggers } from './cards/z-report-sheet.ts'
import { container } from './cards/shared.ts'
import { matchParent } from '@divkitframework/jsonbuilder'
import { inventory, orderLines, orders, preferences } from './collections.ts'
import { inventoryList, inventoryLowCount, inventoryStockValue } from './queries.ts'

const body = (card: any) => card.card.states[0].div

/**
 * Merge every variable declared by the three screens onto `hub.card.variables`
 * so `DivKitRenderer` declares the full `owner.*` / `user.*` state once on
 * startup and preserves it across tab switches.
 */
const declarations = (...cards: any[]) => {
  const byName = new Map<string, any>()
  for (const card of cards) {
    for (const variable of card.card.variables as any[]) byName.set(variable.name, variable)
  }
  return [...byName.values()]
}

/**
 * Card-level timers and triggers, lifted off the tool cards onto the hub.
 *
 * A tool card reaches the device as a bare div body (the host wraps it), so only the hub's
 * `card` document can declare them. Timer ids must be unique, so they are deduped by id.
 */
const cardTimers = (...cards: any[]) => {
  const byId = new Map<string, any>()
  for (const card of cards) {
    for (const timer of (card.card.timers ?? []) as any[]) byId.set(timer.id, timer)
  }
  return [...byId.values()]
}

const cardTriggers = (...cards: any[]) =>
  cards.flatMap((card) => (card.card.variable_triggers ?? []) as any[])

const pages = [
  { id: 'owner_pos', div: body(posCard) },
  { id: 'owner_inventory', div: body(inventoryCard) },
  { id: 'owner_sales', div: body(salesHistoryCard) },
]

const stockValueOp = {
  url: 'local-db://op/db.query',
  payload: { ...inventoryStockValue, output: { stock_value: 'owner.inv_total_value' } },
}

const seedOps = [
  {
    url: 'local-db://op/db.query',
    payload: {
      ...inventoryList(50),
      output: { _json: 'owner.catalog_json', _count: 'owner.catalog_count' },
    },
  },
  {
    url: 'local-db://op/db.query',
    payload: {
      ...inventoryList(100),
      output: { _json: 'owner.inventory_json', _count: 'owner.inventory_count' },
    },
  },
  {
    url: 'local-db://op/db.query',
    payload: { ...inventoryLowCount(), output: { _count: 'owner.inv_low_count' } },
  },
  ...salesLedgerActions('seed_sales'),
  stockValueOp,
  ...salesTotalsActions,
]

const meta: WorkspaceMeta = {
  title: 'APEX Owner',
  subtitle: 'POS, stock & handoff',
  terminal: 'POS-001',
  accent: '#6D4AFF',
  mode: 'HYBRID',
  capabilities: ['scanner', 'printer', 'haptics', 'beeper', 'biometrics', 'clipboard', 'push'],
  tools: {
    hapticVibration: true,
    hardwareBeeperAudio: true,
    cameraBarcodeScanner: true,
    supervisorBiometricAuth: true,
    clipboardAccess: true,
    backgroundAlertsPush: true,
    offlinePageCaching: true,
    realtimeEngineWsSse: true,
  },
  urls: {
    tunnel: 'https://apex-owner.local/',
    lan: 'http://192.168.1.21:8089',
    updates: { slug: 'owner-pos' },
  },
  version: { major: 1, minor: 8, patch: 0 },
  unread: 0,
}

const hub = {
  card: {
    log_id: 'owner_hub',
    variables: declarations(posCard, inventoryCard, salesHistoryCard),
    // The Z-Report carousel timer and its triggers belong to the sheet, which lives on the hub.
    timers: [...cardTimers(posCard, inventoryCard, salesHistoryCard), ...zReportTimers],
    variable_triggers: [
      ...cardTriggers(posCard, inventoryCard, salesHistoryCard),
      ...zReportVariableTriggers,
    ],
    seed_ops: seedOps,
    states: [
      {
        state_id: 0,
        // The Z-Report sheet is mounted once, above every page: the POS tab and the Sales tab
        // both open it, and a second copy would mean two sheet instances and two QR timers.
        div: container({
          orientation: 'overlap',
          width: matchParent(),
          height: matchParent(),
          items: [
            nav({
              initial: 'owner_pos',
              tabs: [
                {
                  id: 'owner_pos',
                  label: 'POS',
                  icon: 'pos',
                  actions: [seedOps[0]],
                },
                {
                  id: 'owner_inventory',
                  label: 'Inventory',
                  icon: 'stock',
                  actions: [seedOps[1], seedOps[2], stockValueOp],
                },
                {
                  id: 'owner_sales',
                  label: 'Sales',
                  icon: 'receipt',
                  // Opening Sales re-reads the ledger and the three settled totals, so a charge
                  // made on the POS tab is visible in the footer without leaving the screen. The
                  // ledger read is unfiltered, so it resets the method chip rather than leaving a
                  // stale "M-Pesa" above every receipt.
                  actions: [...salesLedgerActions('sales_tab_open'), ...salesTotalsActions],
                },
              ],
              cards: pages as Array<{ id: string; div: any }>,
            }),
            zReportBottomSheet,
          ],
        }),
      },
    ],
  },
}

export const ownerPos: WorkspaceDefinition = {
  slug: 'owner-pos',
  manifestId: 'owner_pos',
  meta,
  hub: hub as any,
  cards: pages.map((page) => ({ name: page.id, card: page.div as any })),
  catalog: {
    title: 'APEX Owner',
    subtitle: 'Checkout, stock and sales history',
    entries: [
      { file: 'owner_pos', label: 'POS', icon: 'pos', accent_color: '#6D4AFF', subtitle: 'Quick checkout' },
      {
        file: 'owner_inventory',
        label: 'Inventory',
        icon: 'stock',
        accent_color: '#2563EB',
        subtitle: 'Stock levels and restock',
      },
      {
        file: 'owner_sales',
        label: 'Sales history',
        icon: 'receipt',
        accent_color: '#059669',
        subtitle: 'Receipts, refunds and Z-report',
      },
    ],
  },
  collections: [inventory, orders, orderLines, preferences].map((collection) => ({
    file: `${collection.name}.json`,
    json: collection,
  })),
  targets: { android: true },
}