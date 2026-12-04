/**
 * Owner POS collections (`inventory`, `orders`, `order_lines`) plus `custHistory`/`custProfile`
 * kept exported for `client/src/workspace/localDb.test.ts`.
 */

export const inventory = {
  name: 'inventory',
  schema: {
    fields: {
      sku: { type: 'string', required: true, unique: true },
      name: { type: 'string', required: true, max_length: 60 },
      price: { type: 'number', min: 0 },
      photo_url: { type: 'string' },
      code: { type: 'string' },
      barcode: { type: 'string', sql_indexed: true },
      description: { type: 'string', max_length: 240 },
      stock: { type: 'number', min: 0 },
    },
    policies: {
      read: 'public',
      create: 'public',
      update: 'public',
      delete: 'public',
    },
    lookup: { field: 'barcode', secondary_field: 'sku' },
  },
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
}

export const orderLines = {
  name: 'order_lines',
  schema: {
    fields: {
      order_id: { type: 'string', required: true },
      sku: { type: 'string', required: true },
      item_name: { type: 'string' },
      unit_price: { type: 'number', min: 0 },
      quantity: { type: 'number', min: 0 },
    },
    policies: {
      read: 'public',
      create: 'public',
      update: 'public',
      delete: 'public',
    },
    append: {
      parent: 'orders',
      parent_field: 'order_id',
      merge_key: 'sku',
      quantity_field: 'quantity',
      stock: { collection: 'inventory', match_field: 'sku', stock_field: 'stock' },
    },
  },
  seed: [],
}

export const orders = {
  name: 'orders',
  schema: {
    fields: {
      status: { type: 'string', options: ['draft', 'submitted', 'paid', 'void'] },
      total: { type: 'number', min: 0 },
      total_display: { type: 'string' },
      item_count: { type: 'number', min: 0 },
      payment_method: { type: 'string', options: ['M-Pesa', 'Cash', 'Card'] },
      receipt_no: { type: 'string' },
      created_at: { type: 'string' },
      shop_name: { type: 'string' },
      shop_terminal: { type: 'string' },
      checksum: { type: 'string' },
      payload_json: { type: 'string' },
    },
    policies: {
      read: 'public',
      create: 'public',
      update: 'public',
      delete: 'public',
    },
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
      child_fields: ['sku', 'item_name', 'unit_price', 'quantity'],
      child_computed: {
        line_total_display: 'round2(unit_price * quantity)',
        unit_price_display: 'unit_price',
        name_and_qty: 'item_name',
        total_display: 'total',
        subtotal_display: 'total',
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
      created_at: 'Today, 1:32 PM',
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
      created_at: 'Today, 12:48 PM',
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
      created_at: 'Today, 11:10 AM',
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
      created_at: 'Today, 9:35 AM',
      shop_name: 'APEX Market',
      shop_terminal: 'POS-001',
      checksum: 'demo-4',
      payload_json: '{}',
    },
  ],
}

export const custHistory = {
  name: 'cust_history',
  schema: {
    fields: {
      shop_terminal: { type: 'string', required: true },
      shop_name: { type: 'string', required: true },
      order_id: { type: 'string', required: true },
      payload_json: { type: 'string', required: true },
      checksum: { type: 'string' },
      item_count: { type: 'number', min: 0 },
      total: { type: 'string' },
      received_at: { type: 'string' },
    },
  },
  seed: [
    {
      shop_terminal: 'Register',
      shop_name: 'APEX Market',
      order_id: 'ORD-1042',
      payload_json: '{}',
      checksum: 'demo-1',
      item_count: 3,
      total: '12.40',
      received_at: '2026-11-28 09:14',
    },
    {
      shop_terminal: 'Register',
      shop_name: 'APEX Market',
      order_id: 'ORD-1041',
      payload_json: '{}',
      checksum: 'demo-2',
      item_count: 2,
      total: '7.20',
      received_at: '2026-11-27 18:02',
    },
  ],
}

export const custProfile = {
  name: 'cust_profile',
  schema: {
    fields: {
      customer_name: { type: 'string', required: true },
      loyalty_id: { type: 'string', unique: true },
      preferred_store: { type: 'string' },
      loyalty_tier: { type: 'string' },
    },
    policies: {
      read: 'public',
      create: 'public',
      update: 'public',
      delete: 'public',
    },
  },
  seed: [
    {
      customer_name: 'Ava Thompson',
      loyalty_id: 'LOY-1001',
      preferred_store: 'APEX Market · Register',
      loyalty_tier: 'Gold',
    },
  ],
}

export const collections = [inventory, orders, orderLines, custHistory, custProfile]