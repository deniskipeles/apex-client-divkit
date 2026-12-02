import {
  ArrayVariable,
  BooleanVariable,
  DictVariable,
  NumberVariable,
  StringVariable,
} from '@divkitframework/jsonbuilder'

/**
 * Customer handoff state. Everything here is either a plain variable the card writes or the
 * output target of an engine op (`doc.append` / `doc.unpack` / `db.query`), so the surface has
 * no host-side operations behind it. Types match what those ops emit.
 */
export const customerVariables = () => [
  new StringVariable({ name: 'cust.tab', value: 'products' }),
  new StringVariable({ name: 'cust.shop_name', value: 'APEX Market' }),
  new StringVariable({ name: 'cust.shop_terminal', value: 'Register' }),
  new StringVariable({ name: 'cust.search_query', value: '' }),
  new StringVariable({ name: 'cust.customer_name', value: 'Ava Thompson' }),
  new StringVariable({ name: 'cust.loyalty_id', value: 'LOY-1001' }),
  new StringVariable({ name: 'cust.preferred_store', value: 'APEX Market · Register' }),
  new StringVariable({ name: 'cust.loyalty_tier', value: 'Gold' }),
  new StringVariable({ name: 'cust.profile_saved', value: '' }),
  new ArrayVariable({ name: 'cust.catalog_preview', value: [] }),
  new NumberVariable({ name: 'cust.catalog_count', value: 0 }),
  new ArrayVariable({ name: 'cust.history', value: [] }),
  new NumberVariable({ name: 'cust.history_count', value: 0 }),
  new StringVariable({ name: 'cust.detail_id', value: '' }),
  new StringVariable({ name: 'cust.detail_order_id', value: '' }),
  new StringVariable({ name: 'cust.detail_shop', value: '' }),
  new StringVariable({ name: 'cust.detail_terminal', value: '' }),
  new NumberVariable({ name: 'cust.detail_items', value: 0 }),
  new NumberVariable({ name: 'cust.detail_total', value: 0 }),
  new StringVariable({ name: 'cust.detail_received', value: '' }),
  new StringVariable({ name: 'cust.detail_payload', value: '' }),
  new StringVariable({ name: 'cust.scan_input', value: '' }),
  new StringVariable({ name: 'cust.scan_chunks_json', value: '[]' }),
  new StringVariable({ name: 'cust.scan_status', value: 'No chunks yet' }),
  new StringVariable({ name: 'cust.scan_reason', value: '' }),
  new NumberVariable({ name: 'cust.scan_count', value: 0 }),
  new StringVariable({ name: 'cust.received_reason', value: '' }),
  new StringVariable({ name: 'cust.received_payload', value: '' }),
  new StringVariable({ name: 'cust.received_order_id', value: '' }),
  new StringVariable({ name: 'cust.received_shop', value: '' }),
  new StringVariable({ name: 'cust.received_terminal', value: '' }),
  new NumberVariable({ name: 'cust.received_total', value: 0 }),
  new NumberVariable({ name: 'cust.received_items', value: 0 }),
  new StringVariable({ name: 'cust.saved_id', value: '' }),
  new StringVariable({ name: 'cust.save_reason', value: '' }),
]
