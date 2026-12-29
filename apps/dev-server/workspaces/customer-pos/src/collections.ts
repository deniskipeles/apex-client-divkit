import { defineCollection, field } from '@apex/query/schema'

/**
 * Customer wallet collections:
 *   - `cust_receipts`: digital receipts unpacked from the kiosk's animated QRs.
 *   - `customer_profile`: customer identity card packed with `doc.pack` for QR sharing.
 */

export const CustomerReceipts = defineCollection(
  'cust_receipts',
  {
    kind: field.text({ required: true }),
    receipt_no: field.text({ required: true }),
    shop_name: field.text({ required: true }),
    shop_terminal: field.text(),
    order_id: field.text(),
    payment_method: field.text(),
    status: field.text(),
    total: field.number({ min: 0 }),
    total_display: field.text(),
    item_count: field.number({ min: 0 }),
    lines_json: field.text(),
    payload_json: field.text(),
    checksum: field.text(),
    received_at: field.text(),
  },
  {
    id: 1,
    seed: [
      {
        kind: 'receipt',
        receipt_no: '#RCP-1001',
        shop_name: 'APEX Market',
        shop_terminal: 'POS-001',
        order_id: '1',
        payment_method: 'M-Pesa',
        status: 'paid',
        total: 12.4,
        total_display: '12.40',
        item_count: 3,
        lines_json: JSON.stringify([
          { sku: 'LAT-01', item_name: 'Latte', unit_price: 4.5, quantity: 2 },
          { sku: 'CRO-01', item_name: 'Croissant', unit_price: 3.4, quantity: 1 },
        ]),
        payload_json: '{}',
        checksum: 'demo-1',
        received_at: '23 Dec 2026 13:32',
      },
    ],
  },
)

export const CustomerProfile = defineCollection(
  'customer_profile',
  {
    full_name: field.text({ required: true, minLength: 1, maxLength: 80 }),
    phone: field.text({ maxLength: 30 }),
    email: field.text({ maxLength: 80 }),
    loyalty_id: field.text({ maxLength: 40 }),
    city: field.text({ maxLength: 60 }),
    notes: field.text({ maxLength: 500 }),
    updated_at: field.text(),
    payload_json: field.text(),
    checksum: field.text(),
    chunks_json: field.text(),
    chunk_bytes: field.number(),
    chunk_count: field.number(),
  },
  {
    id: 2,
    schema: {
      // Explicit header fields so `doc.pack` never re-embeds `payload_json` / `chunks_json`.
      canonical: {
        fields: ['id', 'full_name', 'phone', 'email', 'loyalty_id', 'city', 'notes', 'updated_at'],
        chunk_bytes: 360,
      },
    },
    seed: [
      {
        id: 'me',
        full_name: 'Amina Wanjiku',
        phone: '+254 712 345 678',
        email: 'amina@example.co.ke',
        loyalty_id: 'APEX-CUST-0421',
        city: 'Nairobi',
        notes: 'Digital M-Pesa receipts preferred',
        updated_at: 'Today',
      },
    ],
  },
)

export const custReceipts = CustomerReceipts.toJSON()
export const customerProfile = CustomerProfile.toJSON()