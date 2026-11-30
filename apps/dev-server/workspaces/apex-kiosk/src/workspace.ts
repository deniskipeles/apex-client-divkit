import { nav } from '../../core/divkit/nav.ts'
import type { WorkspaceDefinition, WorkspaceMeta } from '../../core/types.ts'
import { queryAction } from './blocks.ts'
import {
  buildConfirmDeleteProductCard,
  buildMapBarcodePickerCard,
  buildOwnerAnalyticsCard,
  buildOwnerCheckoutSheet,
  buildOwnerInventoryCard,
  buildOwnerPosAddSheet,
  buildOwnerPosCard,
  buildOwnerQrSequenceCard,
  buildProductModalCard,
  buildScanSheetCard,
} from './cards.ts'
import { inventory, orderLines, orders } from './collections.ts'
import { ownerVariables, productFormVariables } from './variables.ts'

const body = (card: any) => card.card.states[0].div

const loadInventory = queryAction('tab_inv_load', 'inventory', {
  orderBy: 'name',
  limit: 100,
  listVar: 'owner.inv_items',
  countVar: 'owner.inv_count',
})

const loadOrders = queryAction('tab_orders_load', 'orders', {
  limit: 20,
  listVar: 'owner.orders_json',
  countVar: 'owner.orders_count',
})

const pages = [
  { id: 'owner_pos', div: body(buildOwnerPosCard()) },
  { id: 'owner_inventory', div: body(buildOwnerInventoryCard()) },
  { id: 'owner_analytics', div: body(buildOwnerAnalyticsCard()) },
  { id: 'owner_checkout_sheet', div: body(buildOwnerCheckoutSheet()) },
  { id: 'owner_qr_sequence', div: body(buildOwnerQrSequenceCard()) },
  { id: 'product_modal', div: body(buildProductModalCard()) },
  { id: 'owner_scan_sheet', div: body(buildScanSheetCard()) },
  { id: 'owner_pos_add_sheet', div: body(buildOwnerPosAddSheet()) },
  { id: 'map_barcode_picker', div: body(buildMapBarcodePickerCard()) },
  { id: 'confirm_delete_product', div: body(buildConfirmDeleteProductCard()) },
]

const meta: WorkspaceMeta = {
  title: 'APEX Owner',
  subtitle: 'POS, stock & handoff',
  terminal: 'POS-001',
  accent: '#6D4AFF',
  mode: 'HYBRID',
  capabilities: ['scanner', 'printer', 'haptics', 'beeper', 'clipboard'],
  tools: {
    hapticVibration: true,
    hardwareBeeperAudio: true,
    cameraBarcodeScanner: true,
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
  schemaVersion: '1.6',
  unread: 0,
}

const hub = {
  card: {
    log_id: 'owner_hub',
    variables: [...ownerVariables(), ...productFormVariables()] as any,
    // Runs before the card renders, so the POS and Analytics tabs open populated.
    seed_ops: [
      {
        url: 'local-db://op/db.query',
        payload: {
          collection: 'inventory',
          order_by: 'name',
          limit: 100,
          json_list_var: 'owner.inv_items',
          output: { _count: 'owner.inv_count' },
        },
      },
      {
        url: 'local-db://op/db.query',
        payload: {
          collection: 'orders',
          limit: 20,
          json_list_var: 'owner.orders_json',
          output: { _count: 'owner.orders_count' },
        },
      },
    ],
    states: [
      {
        state_id: 0,
        div: nav({
          initial: 'owner_pos',
          tabs: [
            { id: 'owner_pos', label: 'POS', icon: 'pos' },
            { id: 'owner_inventory', label: 'Inventory', icon: 'stock', actions: [loadInventory] },
            {
              id: 'owner_analytics',
              label: 'Analytics',
              icon: 'bar_chart',
              actions: [loadOrders, loadInventory],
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
    subtitle: 'Point of sale, inventory and analytics',
    entries: pages.map((page) => ({
      file: page.id,
      label: page.id.replace(/_/g, ' '),
      icon: 'pos',
      accent_color: '#6D4AFF',
      subtitle: '',
    })),
  },
  collections: [inventory, orders, orderLines].map((collection) => ({
    file: `${collection.name}.json`,
    json: collection,
  })),
  targets: { android: true },
}
