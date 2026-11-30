import { nav } from '../../core/divkit/nav.ts'
import type { WorkspaceDefinition, WorkspaceMeta } from '../../core/types.ts'
import {
  buildCustomerHistoryCard,
  buildCustomerHistoryDetailCard,
  buildCustomerProfileCard,
  buildCustomerScanCard,
  buildCustomerShopCard,
} from '../../apex-kiosk/src/cards.ts'
import { custHistory, custProfile, inventory } from '../../apex-kiosk/src/collections.ts'
import { customerVariables } from '../../apex-kiosk/src/variables.ts'
import { queryAction } from '../../apex-kiosk/src/blocks.ts'

const body = (card: any) => card.card.states[0].div

const loadCatalog = queryAction('tab_products_load', 'inventory', {
  orderBy: 'name',
  limit: 20,
  listVar: 'cust.catalog_preview',
  countVar: 'cust.catalog_count',
})

const loadHistory = queryAction('tab_history_load', 'cust_history', {
  limit: 50,
  listVar: 'cust.history',
  countVar: 'cust.history_count',
})

const pages = [
  { id: 'products', div: body(buildCustomerShopCard()) },
  { id: 'history', div: body(buildCustomerHistoryCard()) },
  { id: 'profile', div: body(buildCustomerProfileCard()) },
  { id: 'customer_scan', div: body(buildCustomerScanCard()) },
  { id: 'customer_history_detail', div: body(buildCustomerHistoryDetailCard()) },
]

const meta: WorkspaceMeta = {
  title: 'APEX Customer',
  subtitle: 'Catalog, receipts & loyalty',
  terminal: 'KIOSK-01',
  accent: '#0EA5E9',
  mode: 'HYBRID',
  capabilities: ['scanner', 'clipboard'],
  tools: {
    hapticVibration: true,
    hardwareBeeperAudio: false,
    cameraBarcodeScanner: true,
    clipboardAccess: true,
    backgroundAlertsPush: false,
    offlinePageCaching: true,
    realtimeEngineWsSse: false,
  },
  urls: {
    tunnel: 'https://apex-customer.local/',
    lan: 'http://192.168.1.22:8089',
    client_id: 'pk_live_customer_local',
    updates: { slug: 'customer-pos' },
  },
  schemaVersion: '1.0',
  unread: 0,
}

const hub = {
  card: {
    log_id: 'customer_hub',
    variables: customerVariables() as any,
    seed_ops: [
      {
        url: 'local-db://op/db.query',
        payload: {
          collection: 'inventory',
          order_by: 'name',
          limit: 20,
          json_list_var: 'cust.catalog_preview',
          output: { _count: 'cust.catalog_count' },
        },
      },
      {
        url: 'local-db://op/db.query',
        payload: {
          collection: 'cust_history',
          limit: 50,
          json_list_var: 'cust.history',
          output: { _count: 'cust.history_count' },
        },
      },
      {
        url: 'local-db://op/db.query_one',
        payload: {
          collection: 'cust_profile',
          output: {
            id: 'cust.profile_id',
            customer_name: 'cust.customer_name',
            loyalty_id: 'cust.loyalty_id',
            preferred_store: 'cust.preferred_store',
            loyalty_tier: 'cust.loyalty_tier',
          },
        },
      },
    ],
    states: [
      {
        state_id: 0,
        div: nav({
          initial: 'products',
          tabs: [
            { id: 'products', label: 'Products', icon: 'storefront', actions: [loadCatalog] },
            { id: 'history', label: 'History', icon: 'receipt', actions: [loadHistory] },
            { id: 'profile', label: 'Profile', icon: 'customer' },
          ],
          cards: pages as Array<{ id: string; div: any }>,
        }),
      },
    ],
  },
}

export const customerPos: WorkspaceDefinition = {
  slug: 'customer-pos',
  manifestId: 'customer_pos',
  meta,
  hub: hub as any,
  cards: pages.map((page) => ({ name: page.id, card: page.div as any })),
  catalog: {
    title: 'APEX Customer',
    subtitle: 'Browse the catalog and keep your receipts',
    entries: pages.map((page) => ({
      file: page.id,
      label: page.id.replace(/_/g, ' '),
      icon: 'storefront',
      accent_color: '#0EA5E9',
      subtitle: '',
    })),
  },
  collections: [inventory, custHistory, custProfile].map((collection) => ({
    file: `${collection.name}.json`,
    json: collection,
  })),
  targets: { android: true },
}
