import { describe, expect, it } from 'vitest'
import {
  buildCustomerHistoryCard,
  buildCustomerScanCard,
  buildCustomerShopCard,
  buildOwnerCheckoutSheet,
  buildOwnerInventoryCard,
  buildOwnerPosCard,
  buildOwnerQrSequenceCard,
  buildProductModalCard,
  buildScanSheetCard,
} from './cards.ts'

const BANNED_VISIBLE_PATTERNS = [
  /\bkiosk\.[a-z0-9_]+/i,
  /\bpos\.[a-z0-9_]+/i,
  /\bcust\.[a-z0-9_]+/i,
  /\binventory\.[a-z0-9_]+/i,
  /\bproduct\.[a-z0-9_]+/i,
  /\bowner\.[a-z0-9_]+/i,
  /\bdb\.[a-z0-9_]+/i,
  /\buser\.[a-z0-9_]+/i,
  /:\d{4,5}\b/,
  /\b[0-9a-f]{32,64}\b/i,
  /^\s*\{.*\}\s*$/,
]

function collectVisibleStrings(node: unknown, out: string[] = []): string[] {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) collectVisibleStrings(item, out)
    return out
  }
  const rec = node as Record<string, unknown>
  for (const key of ['text', 'label', 'hint_text', 'empty_label', 'unavailable_copy', 'collapsed_label']) {
    const val = rec[key]
    if (typeof val === 'string' && !val.startsWith('@{') && !val.startsWith('$item.')) {
      out.push(val)
    }
  }
  for (const [k, v] of Object.entries(rec)) {
    if (k !== 'actions' && k !== 'variables') collectVisibleStrings(v, out)
  }
  return out
}

describe('owner / customer UI copy', () => {
  it('never leaks internal identifiers into visible card copy', () => {
    const cards = [
      buildOwnerPosCard(),
      buildOwnerCheckoutSheet(),
      buildOwnerQrSequenceCard(),
      buildOwnerInventoryCard(),
      buildProductModalCard(),
      buildScanSheetCard(),
      buildCustomerShopCard(),
      buildCustomerHistoryCard(),
      buildCustomerScanCard(),
    ]
    for (const card of cards) {
      for (const visible of collectVisibleStrings(card)) {
        for (const re of BANNED_VISIBLE_PATTERNS) {
          expect(re.test(visible), `Banned identifier "${visible}" matched ${re}`).toBe(false)
        }
      }
    }
  })
})
