import { nav } from '../../core/divkit/nav.ts'
import type { WorkspaceDefinition, WorkspaceMeta } from '../../core/types.ts'
import { inventoryCard } from './cards/inventory-card.ts'
import { posCard } from './cards/pos-card.ts'
import { salesHistoryCard } from './cards/sales-history-card.ts'
import { inventory, orderLines, orders } from './collections.ts'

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

const pages = [
  { id: 'owner_pos', div: body(posCard) },
  { id: 'owner_inventory', div: body(inventoryCard) },
  { id: 'owner_sales', div: body(salesHistoryCard) },
]

const stockValueOp = {
  url: 'local-db://op/db.query',
  payload: {
    collection: 'inventory',
    select: [
      {
        expr: "json_extract(records.data, '$.price') * json_extract(records.data, '$.stock')",
        fn: 'sum',
        as: 'stock_value',
      },
    ],
    single: true,
    output: { stock_value: 'owner.inv_total_value' },
  },
}

const seedOps = [
  {
    url: 'local-db://op/db.query',
    payload: {
      collection: 'inventory',
      sort: 'name',
      limit: 50,
      output: { _json: 'owner.catalog_json', _count: 'owner.catalog_count' },
    },
  },
  {
    url: 'local-db://op/db.query',
    payload: {
      collection: 'inventory',
      sort: 'name',
      limit: 100,
      output: { _json: 'owner.inventory_json', _count: 'owner.inventory_count' },
    },
  },
  {
    url: 'local-db://op/db.query',
    payload: {
      collection: 'inventory',
      where: { stock: { $lte: 5 } },
      limit: 100,
      output: { _count: 'owner.inv_low_count' },
    },
  },
  {
    url: 'local-db://op/db.query',
    payload: {
      collection: 'orders',
      where: { status: { $neq: 'draft' } },
      sort: '-id',
      limit: 50,
      output: { _json: 'owner.sales_json', _count: 'owner.sales_count' },
    },
  },
  stockValueOp,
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
    client_id: 'pk_live_bdbc75560c43b6605370bf4a',
    updates: { slug: 'owner-pos' },
  },
  schemaVersion: '1.7',
  unread: 0,
}

const hub = {
  card: {
    log_id: 'owner_hub',
    variables: declarations(posCard, inventoryCard, salesHistoryCard),
    seed_ops: seedOps,
    states: [
      {
        state_id: 0,
        div: nav({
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
              actions: [seedOps[3]],
            },
          ],
          cards: pages as Array<{ id: string; div: any }>,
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
  collections: [inventory, orders, orderLines].map((collection) => ({
    file: `${collection.name}.json`,
    json: collection,
  })),
  targets: { android: true },
}