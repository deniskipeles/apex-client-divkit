import { nav } from '../../core/divkit/nav.ts'
import type { WorkspaceDefinition, WorkspaceMeta } from '../../core/types.ts'
import { profileCard, timers as profileTimers, variable_triggers as profileTriggers } from './cards/profile-card.ts'
import { receiptsCard } from './cards/receipts-card.ts'
import { refreshProfileAction, refreshReceiptsActions } from './cards/shared.ts'
import { custReceipts, customerProfile } from './collections.ts'

const body = (card: any) => card.card.states[0].div

const declarations = (...cards: any[]) => {
  const byName = new Map<string, any>()
  for (const card of cards) {
    for (const variable of card.card.variables as any[]) byName.set(variable.name, variable)
  }
  return [...byName.values()]
}

const pages = [
  { id: 'cust_receipts', div: body(receiptsCard) },
  { id: 'cust_profile', div: body(profileCard) },
]

const seedOps = [
  ...refreshReceiptsActions('seed'),
  refreshProfileAction('seed_profile'),
]

const meta: WorkspaceMeta = {
  title: 'APEX Customer',
  subtitle: 'Receipts & profile',
  terminal: 'CUST-001',
  accent: '#059669',
  mode: 'HYBRID',
  capabilities: ['scanner', 'haptics', 'beeper', 'clipboard'],
  tools: {
    hapticVibration: true,
    hardwareBeeperAudio: true,
    cameraBarcodeScanner: true,
    clipboardAccess: true,
    offlinePageCaching: true,
  },
  urls: {
    tunnel: 'https://apex-customer.local/',
    lan: 'http://192.168.1.22:8089',
    updates: { slug: 'customer-pos' },
  },
  version: { major: 1, minor: 0, patch: 0 },
  unread: 0,
}

const hub = {
  card: {
    log_id: 'customer_hub',
    variables: declarations(receiptsCard, profileCard),
    timers: profileTimers,
    variable_triggers: profileTriggers,
    seed_ops: seedOps,
    states: [
      {
        state_id: 0,
        div: nav({
          initial: 'cust_receipts',
          tabs: [
            {
              id: 'cust_receipts',
              label: 'Receipts',
              icon: 'receipt',
              actions: refreshReceiptsActions('tab_receipts'),
            },
            {
              id: 'cust_profile',
              label: 'Profile',
              icon: 'customer',
              actions: [refreshProfileAction('tab_profile')],
            },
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
    subtitle: 'Digital receipts and shareable customer profile',
    entries: [
      {
        file: 'cust_receipts',
        label: 'Receipts',
        icon: 'receipt',
        accent_color: '#059669',
        subtitle: 'Scan kiosk QRs & save receipts',
      },
      {
        file: 'cust_profile',
        label: 'Profile',
        icon: 'customer',
        accent_color: '#2563EB',
        subtitle: 'Customer info & QR sharing',
      },
    ],
  },
  collections: [custReceipts, customerProfile].map((collection) => ({
    file: `${collection.name}.json`,
    json: collection,
  })),
  targets: { android: true },
}