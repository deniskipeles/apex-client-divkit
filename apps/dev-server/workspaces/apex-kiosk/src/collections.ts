import { defineCollection, field } from '@apex/query/schema'

/**
 * The kiosk's three collections, authored once with `@apex/query/schema`.
 *
 * `toJSON()` emits the document the engine stores, so the builders are the source and the
 * exported JSON is derived. `Inventory` / `Orders` / `OrderLines` also type the v2 queries in
 * `queries.ts`, which is why both forms are exported.
 */

export const Inventory = defineCollection(
  'inventory',
  {
    sku: field.text({ required: true, unique: true }),
    name: field.text({ required: true, maxLength: 60 }),
    price: field.number({ min: 0 }),
    photo_url: field.text(),
    code: field.text(),
    barcode: field.text({ sqlIndexed: true }),
    description: field.text({ maxLength: 240 }),
    stock: field.number({ min: 0 }),
  },
  {
    lookup: { field: 'barcode', secondary: 'sku' },
    seed: [
      {
        sku: 'LAT-01',
        name: 'Latte',
        price: 4.5,
        code: '0123456789012',
        barcode: '0123456789012',
        stock: 24,
        photo_url: 'https://images.unsplash.com/photo-1447933601403-0c6688de566e?w=150&h=150&fit=crop',
      },
      {
        sku: 'TEA-01',
        name: 'Green Tea',
        price: 3.2,
        code: '0123456789029',
        barcode: '0123456789029',
        stock: 18,
        photo_url: 'https://images.unsplash.com/photo-1556679343-c7306c1976bc?w=150&h=150&fit=crop',
      },
      {
        sku: 'MUF-01',
        name: 'Blueberry Muffin',
        price: 2.8,
        code: '0123456789036',
        barcode: '0123456789036',
        stock: 8,
        photo_url: 'https://images.unsplash.com/photo-1607958996333-41aef7caefaa?w=150&h=150&fit=crop',
      },
      {
        sku: 'WAT-01',
        name: 'Mineral Water',
        price: 1.5,
        code: '0123456789043',
        barcode: '0123456789043',
        stock: 40,
        photo_url: 'https://images.unsplash.com/photo-1563636619-e9143da7973b?w=150&h=150&fit=crop',
      },
      {
        sku: 'CRO-01',
        name: 'Croissant',
        price: 3.6,
        code: '0123456789050',
        barcode: '0123456789050',
        stock: 2,
        photo_url: 'https://images.unsplash.com/photo-1555507036-ab1f4038808a?w=150&h=150&fit=crop',
      },
    ],
  },
)

export const Orders = defineCollection(
  'orders',
  {
    status: field.enum('draft', 'submitted', 'paid', 'void'),
    total: field.number({ min: 0 }),
    total_display: field.text(),
    item_count: field.number({ min: 0 }),
    payment_method: field.enum('M-Pesa', 'Cash', 'Card'),
    receipt_no: field.text(),
    created_at: field.text(),
    shop_name: field.text(),
    shop_terminal: field.text(),
    checksum: field.text(),
    payload_json: field.text(),
  },
  {
    schema: {
      aggregates: [
        {
          target: 'order_lines',
          foreign_field: 'order_id',
          outputs: {
            item_count: 'sum(quantity)',
            line_count: 'count()',
            total: 'round2(sum(unit_price * quantity))',
          },
          editable_status: ['draft'],
          require_non_empty: true,
          commit_status: 'submitted',
        },
      ],
      canonical: {
        child: 'order_lines',
        child_foreign_field: 'order_id',
        // The packed transfer payload carries the receipt header only. Omitting `fields` makes
        // `build-workspaces` derive it from every schema field, so `payload_json` (the previous
        // pack) was re-embedded on each tap and the chunk count grew without bound.
        fields: [
          'id',
          'status',
          'total',
          'total_display',
          'item_count',
          'payment_method',
          'receipt_no',
          'created_at',
          'shop_name',
          'shop_terminal',
        ],
        child_fields: ['sku', 'item_name', 'unit_price', 'quantity'],
        // Only fields `order_lines` actually carries: `total_display: 'total'` evaluated to 0 on
        // a line, and the receipt modal's rows then blanked the sales list's totals.
        child_computed: {
          line_total_display: 'round2(unit_price * quantity)',
          unit_price_display: 'unit_price',
          name_and_qty: 'item_name',
        },
        child_json_key: 'lines_json',
        child_count_key: 'item_count',
      },
    },
    seed: [
      {
        status: 'paid',
        total: 12.4,
        total_display: '12.40',
        item_count: 3,
        payment_method: 'M-Pesa',
        receipt_no: '#RCP-1001',
        created_at: '23 Dec 2026 13:32',
        shop_name: 'APEX Market',
        shop_terminal: 'POS-001',
        checksum: 'demo-1',
        payload_json: '{}',
      },
      {
        status: 'paid',
        total: 7.2,
        total_display: '7.20',
        item_count: 2,
        payment_method: 'Card',
        receipt_no: '#RCP-1002',
        created_at: '23 Dec 2026 12:48',
        shop_name: 'APEX Market',
        shop_terminal: 'POS-001',
        checksum: 'demo-2',
        payload_json: '{}',
      },
      {
        status: 'submitted',
        total: 21.5,
        total_display: '21.50',
        item_count: 5,
        payment_method: 'M-Pesa',
        receipt_no: '#RCP-1003',
        created_at: '23 Dec 2026 11:10',
        shop_name: 'APEX Market',
        shop_terminal: 'POS-001',
        checksum: 'demo-3',
        payload_json: '{}',
      },
      {
        status: 'void',
        total: 3.6,
        total_display: '3.60',
        item_count: 1,
        payment_method: 'Cash',
        receipt_no: '#RCP-1004',
        created_at: '23 Dec 2026 09:35',
        shop_name: 'APEX Market',
        shop_terminal: 'POS-001',
        checksum: 'demo-4',
        payload_json: '{}',
      },
    ],
  },
)

export const OrderLines = defineCollection(
  'order_lines',
  {
    order_id: field.text({ required: true }),
    sku: field.text({ required: true }),
    item_name: field.text(),
    unit_price: field.number({ min: 0 }),
    quantity: field.number({ min: 0 }),
  },
  {
    schema: {
      append: {
        parent: 'orders',
        parent_field: 'order_id',
        merge_key: 'sku',
        quantity_field: 'quantity',
        balance: {
          collection: 'inventory',
          match_field: 'sku',
          value_field: 'stock',
          min: 0,
          mode: 'decrement',
          enforce_on_write: true,
          apply_on_commit: true,
          message: 'Only {available} left — quantity unchanged',
        },
      },
    },
    seed: [],
  },
)

/**
 * The workspace's own settings. A row per key, so a card reads and writes one setting without a
 * whole document: the scanner's landing view is `scan_view` (`quick_items` | `cart`), and a
 * workspace that a handset imports fresh ships the default row with it.
 */
export const Preferences = defineCollection(
  'preferences',
  {
    key: field.text({ required: true, unique: true }),
    value: field.text(),
  },
  {
    seed: [
      { key: 'scan_view', value: 'cart' },
      { key: 'scan_add', value: 'auto' },
    ],
  },
)

export const inventory = Inventory.toJSON()
export const orders = Orders.toJSON()
export const orderLines = OrderLines.toJSON()
export const preferences = Preferences.toJSON()
