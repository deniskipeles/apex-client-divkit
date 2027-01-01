import { findIcon, type NativeIcon } from '@apex/pos-ui/android-runtime'

/**
 * Icon rendering for the preview.
 *
 * Resolution is exact (the generated catalog is the device's catalog), but the
 * glyph is drawn from a small inline SVG set; anything outside that set falls
 * back to a labelled chip. The device draws the Material vector, so an unlisted
 * icon is a visual difference, never a behavioural one — the resolved name and
 * category stay inspectable through `data-icon`.
 */

const PATHS: Record<string, string> = {
  shopping_cart: 'M7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm10 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM7 16h11l2-9H6L5 4H2v2h2l3 10Z',
  receipt: 'M6 2h12v20l-3-2-3 2-3-2-3 2V2Zm3 5h6v2H9V7Zm0 4h6v2H9v-2Z',
  payments: 'M3 6h18v12H3V6Zm2 2v2h14V8H5Zm0 4v4h6v-4H5Zm8 0v4h6v-4h-6Z',
  inventory: 'M3 4h18v4H3V4Zm1 6h16v10H4V10Zm4 2v2h8v-2H8Z',
  print: 'M6 3h12v5H6V3ZM4 9h16v7h-3v5H7v-5H4V9Zm4 7v3h8v-3H8Z',
  qr_code: 'M3 3h8v8H3V3Zm2 2v4h4V5H5Zm8-2h8v8h-8V3Zm2 2v4h4V5h-4ZM3 13h8v8H3v-8Zm2 2v4h4v-4H5Zm8-2h3v3h-3v-3Zm5 0h3v3h-3v-3Zm-5 5h3v3h-3v-3Zm5 0h3v3h-3v-3Z',
  storefront: 'M4 4h16l1 5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0l1-5Zm1 8v8h6v-5h2v5h6v-8a5 5 0 0 1-4-1 5 5 0 0 1-8 0 5 5 0 0 1-2 1Z',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-4 0-7 2-7 5v1h14v-1c0-3-3-5-7-5Z',
  search: 'M10 4a6 6 0 1 0 3.9 10.6l4.2 4.2 1.4-1.4-4.2-4.2A6 6 0 0 0 10 4Zm0 2a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z',
  add: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5Z',
  remove: 'M5 11h14v2H5v-2Z',
  arrow_back: 'M11 5 4 12l7 7 1.4-1.4L7.8 13H20v-2H7.8l4.6-4.6L11 5Z',
  check: 'M9.6 16.2 5.4 12l-1.4 1.4 5.6 5.6L20 8.6 18.6 7.2 9.6 16.2Z',
  warning: 'M12 3 1 21h22L12 3Zm1 14h-2v2h2v-2Zm0-6h-2v4h2v-4Z',
  chevron_right: 'M9.4 6 8 7.4l4.6 4.6L8 16.6 9.4 18l6-6-6-6Z',
  notifications: 'M12 2a6 6 0 0 0-6 6v4l-2 3v1h16v-1l-2-3V8a6 6 0 0 0-6-6Zm0 20a3 3 0 0 0 3-3H9a3 3 0 0 0 3 3Z',
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm9 4-2-1 1-3-2-2-3 1-2-2-1-2h-2l-1 2-2 2-3-1-2 2 1 3-2 1v2l2 1-1 3 2 2 3-1 2 2 1 2h2l1-2 2-2 3 1 2-2-1-3 2-1v-2Z',
  lock: 'M6 10V8a6 6 0 1 1 12 0v2h2v12H4V10h2Zm2 0h8V8a4 4 0 0 0-8 0v2Z',
  cloud_upload: 'M12 3 6 9h3v6h6V9h3l-6-6ZM4 18h16v3H4v-3Z',
  download: 'M11 3h2v8h3l-4 5-4-5h3V3ZM4 18h16v3H4v-3Z',
  scan: 'M3 3h6v2H5v4H3V3Zm18 0v6h-2V5h-4V3h6ZM3 15h2v4h4v2H3v-6Zm16 0h2v6h-6v-2h4v-4ZM7 11h10v2H7v-2Z',
  refresh: 'M12 4a8 8 0 1 1-7.4 5H2l3.5-4L9 9H6.6A6 6 0 1 0 12 6V4Z',
  home: 'M12 3 2 12h3v9h6v-6h2v6h6v-9h3L12 3Z',
  dashboard: 'M3 3h8v8H3V3Zm10 0h8v5h-8V3ZM3 13h8v8H3v-8Zm10-3h8v11h-8V10Z',
  trending_up: 'M3 17 9 11l4 4 7-7v3h2V4h-7v2h3l-5 5-4-4-7 7 1 1Z',
  schedule: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm1 5h-2v6l5 3 1-1.7-4-2.3V7Z',
  receipt_long: 'M5 2h14v20l-2-1.5L15 22l-3-2-3 2-2-1.5L5 22V2Zm3 5h8v2H8V7Zm0 4h8v2H8v-2Z',
  sell: 'M3 12 12 3h9v9l-9 9-9-9Zm13-5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z',
  // --- native capability set (drawn in the preview; the device draws the Material vector) ---
  camera: 'M9.4 3 7.6 5H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3.6l-1.8-2H9.4Zm2.6 5a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  folder: 'M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2Z',
  palette: 'M12 2a10 10 0 0 0 0 20 2 2 0 0 0 2-2v-1c0-.6.4-1 1-1h1a4 4 0 0 0 4-4c0-6.1-3.6-12-8-12ZM7 10.5a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm3-4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm4.5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm3.5 4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z',
  copy: 'M8 3h10a2 2 0 0 1 2 2v10h-2V5H8V3ZM6 7h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm0 2v10h10V9H6Z',
  fingerprint: 'M12 3a9 9 0 0 1 9 9c0 2.4-.7 4.6-1.9 6.4l-1.6-1.2A9 9 0 0 0 19 12a7 7 0 0 0-7-7V3Zm0 4a5 5 0 0 1 5 5c0 1.6-.5 3.1-1.4 4.2l-1.5-1.3A3.9 3.9 0 0 0 15 12a3 3 0 0 0-3-3V7ZM6.5 6.4 7.9 7.8A6.9 6.9 0 0 0 6 12c0 2.8 1.1 5.3 2.9 7.1l-1.4 1.4A10.9 10.9 0 0 1 4 12c0-2.1.7-4 2.5-5.6Z',
  category: 'M4 4h7v7H4V4Zm13.5 0L21 8l-3.5 4L14 8l3.5-4ZM7.5 13a4 4 0 1 1 0 8 4 4 0 0 1 0-8ZM14 14h7v7h-7v-7Z',
  wand: 'm5 19 9-9 2 2-9 9H5v-2Zm10.5-14 .9-2.7.9 2.7 2.7.9-2.7.9-.9 2.7-.9-2.7-2.7-.9 2.7-.9Zm4 7 .6-1.8.6 1.8 1.8.6-1.8.6-.6 1.8-.6-1.8-1.8-.6 1.8-.6Z',
  cloud_off: 'M6.5 19a5.5 5.5 0 0 1-.8-10.9L3.5 5.9 4.9 4.5l15.6 15.6-1.4 1.4-1.7-1.7A5.5 5.5 0 0 1 17.5 19h-11Zm10.2-11.2A6.5 6.5 0 0 0 9 5.2l1.7 1.7c.3-.1.7-.1 1-.1 2.4 0 4.4 1.8 4.9 4.1l1.9.4a4.6 4.6 0 0 1 .5 3.6l1.4 1.4A6.5 6.5 0 0 0 23.5 13a6.5 6.5 0 0 0-6.8-5.2Z',
  bolt: 'M7 2v11h3v9l7-12h-4l4-8H7Z',
  public: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm7.9 9h-3.4a15 15 0 0 0-1.2-5.2A8 8 0 0 1 19.9 11ZM12 4.1A13 13 0 0 1 14.5 11h-5A13 13 0 0 1 12 4.1ZM4.1 13h3.4c.2 1.9.6 3.7 1.2 5.2A8 8 0 0 1 4.1 13Zm3.4-2H4.1a8 8 0 0 1 4.6-5.2A15 15 0 0 0 7.5 11ZM12 19.9A13 13 0 0 1 9.5 13h5A13 13 0 0 1 12 19.9Zm2.3-.7c.6-1.5 1-3.3 1.2-5.2h3.4a8 8 0 0 1-4.6 5.2Z',
  data_object: 'M7 4H4a1 1 0 0 0-1 1v4l-2 3 2 3v4a1 1 0 0 0 1 1h3v-2H5.5v-4.3L4 12l1.5-1.7V6H7V4Zm10 0h3a1 1 0 0 1 1 1v4l2 3-2 3v4a1 1 0 0 1-1 1h-3v-2h1.5v-4.3L20 12l1.5-1.7V6H17V4Z',
  screenshot_monitor: 'M4 3h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-6v2h3v2H7v-2h3v-2H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Zm1 2v10h14V5H5Zm2 2h4v1.5H8.5V10H7V7Z',
  database: 'M12 3c-4.4 0-8 1.3-8 3v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6c0-1.7-3.6-3-8-3Zm0 2c3.9 0 6 1 6 1s-2.1 1-6 1-6-1-6-1 2.1-1 6-1Zm6 3.6V18c0 .5-2.2 1-6 1s-6-.5-6-1V8.6A13.9 13.9 0 0 0 12 10c2.2 0 4.3-.4 6-1.4Z',
  analytics: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm2 12h2v-4H7v4Zm4 0h2V8h-2v7Zm4 0h2v-6h-2v6Z',
  haptics: 'M1 8h2v8H1V8Zm20 0h2v8h-2V8ZM4 6h2v12H4V6Zm14 0h2v12h-2V6ZM7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z',
  volume: 'M3 9v6h4l5 5V4L7 9H3Zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4ZM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6Z',
  wallet: 'M4 5h14a2 2 0 0 1 2 2v1h-8a3 3 0 1 0 0 6h8v1a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm8 5a1 1 0 1 0 0 2h8v-2h-8Z',
  history: 'M13 3a9 9 0 1 0 8.9 10.4l-2-.4A7 7 0 1 1 13 5c1.9 0 3.6.8 4.9 2l-2.4 2.5H21V4l-1.7 1.7A9 9 0 0 0 13 3Zm-1 5h2v4.6l3.3 2-1 1.7L12 13.7V8Z',
  bar_chart: 'M4 20h16v2H4v-2Zm2-2V9h3v9H6Zm5 0V4h3v16h-3Zm5 0v-6h3v6h-3Z',
  wifi: 'M12 18.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Zm-4.2-4.3 1.4 1.4a4 4 0 0 1 5.6 0l1.4-1.4a6 6 0 0 0-8.4 0Zm-2.9-2.9 1.4 1.4a8 8 0 0 1 11.4 0l1.4-1.4a10 10 0 0 0-14.2 0ZM2 8.4l1.4 1.4a12.1 12.1 0 0 1 17.2 0L22 8.4a14.1 14.1 0 0 0-20 0Z',
  memory: 'M9 9h6v6H9V9ZM5 5h14v14H5V5Zm1 1v12h12V6H6ZM9 2h2v2H9V2Zm4 0h2v2h-2V2ZM9 20h2v2H9v-2Zm4 0h2v2h-2v-2ZM2 9h2v2H2V9Zm0 4h2v2H2v-2Zm18-4h2v2h-2V9Zm0 4h2v2h-2v-2Z',
  shield: 'M12 2 4 5v6c0 5.5 3.4 10.3 8 11 4.6-.7 8-5.5 8-11V5l-8-3Zm0 2.1 6 2.2V11c0 4.4-2.5 8.3-6 9-3.5-.7-6-4.6-6-9V6.3l6-2.2Z',
  fuel: 'M4 3h8a2 2 0 0 1 2 2v14h2v2H2v-2h2V5a2 2 0 0 1 2-2Zm0 4v6h8V7H4Zm13.5 2 2.6 2.6a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-4 0v-5h-2V9l3-2.5V7Zm1.5 5v4h1v-4h-1Z',
  bell: 'M12 2a6 6 0 0 0-6 6v4l-2 3v1h16v-1l-2-3V8a6 6 0 0 0-6-6Zm0 20a3 3 0 0 0 3-3H9a3 3 0 0 0 3 3Z',
  printer: 'M6 3h12v5H6V3ZM4 9h16v7h-3v5H7v-5H4V9Zm4 7v3h8v-3H8Z',
  qr: 'M3 3h8v8H3V3Zm2 2v4h4V5H5Zm8-2h8v8h-8V3Zm2 2v4h4V5h-4ZM3 13h8v8H3v-8Zm2 2v4h4v-4H5Zm13 0h3v3h-3v-3Zm-3 3h3v3h-3v-3Zm3 3h3v-3h-3v3Z',
  functions: 'M6 4h4v2H7.5a.5.5 0 0 0-.5.5v3c0 .6-.2 1.1-.5 1.5.3.4.5.9.5 1.5v3c0 .3.2.5.5.5H10v2H6a2 2 0 0 1-2-2v-3l-1.5-2L4 9V6a2 2 0 0 1 2-2Zm8 0h4a2 2 0 0 1 2 2v3l1.5 2L20 13v3a2 2 0 0 1-2 2h-4v-2h2.5a.5.5 0 0 0 .5-.5v-3c0-.6.2-1.1.5-1.5-.3-.4-.5-.9-.5-1.5v-3a.5.5 0 0 0-.5-.5H14V4Z',
  signal: 'M2 22h4v-8H2v8Zm6.5 0h4V8h-4v14ZM15 22h4V3h-4v19Z',
  navigation: 'M12 2 4 20.3l.7.7L12 17.9l7.3 3.1.7-.7L12 2Z',
  point_of_sale: 'M6 2h12a2 2 0 0 1 2 2v8H4V4a2 2 0 0 1 2-2Zm1 3v2h4V5H7Zm6 0v2h4V5h-4ZM7 9v1h4V9H7Zm6 0v1h4V9h-4ZM2 14h20v2H2v-2Zm1 4h18v4H3v-4Z',
  close: 'M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4 6.4 5Z',
  cash: 'M11.8 10.9c-2.27-.59-3-1.2-3-2.15 0-1.09 1.01-1.85 2.7-1.85 1.78 0 2.44.85 2.5 2.1h2.21c-.07-1.72-1.12-3.3-3.21-3.81V3h-3v2.16c-1.94.42-3.5 1.68-3.5 3.61 0 2.31 1.91 3.46 4.7 4.13 2.5.6 3 1.48 3 2.41 0 .69-.49 1.79-2.7 1.79-2.06 0-2.87-.92-2.98-2.1h-2.2c.12 2.19 1.76 3.42 3.68 3.83V21h3v-2.15c1.95-.37 3.5-1.5 3.5-3.55 0-2.84-2.43-3.81-4.7-4.4Z',
  location: 'M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7Zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5Z',
  delete: 'M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12ZM8 9h8v10H8V9Zm7.5-5-1-1h-5l-1 1H5v2h14V4h-3.5Z',
  photo: 'M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2ZM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5Z',
  clear: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm5 13.6L15.6 17 12 13.4 8.4 17 7 15.6 10.6 12 7 8.4 8.4 7 12 10.6 15.6 7 17 8.4 13.4 12 17 15.6Z',
  list: 'M3 5h2v2H3V5Zm4 0h14v2H7V5ZM3 11h2v2H3v-2Zm4 0h14v2H7v-2ZM3 17h2v2H3v-2Zm4 0h14v2H7v-2Z',
  edit: 'M3 17.25V21h3.75L17.8 9.94l-3.75-3.75L3 17.25ZM20.7 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83Z',
  calendar: 'M19 3h-1V1h-2v2H8V1H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2Zm0 16H5V8h14v11Z',
  sync: 'M12 4V1L8 5l4 4V6a6 6 0 0 1 5.2 9l1.5 1.5A8 8 0 0 0 12 4Zm0 14a6 6 0 0 1-5.2-9L5.3 7.5A8 8 0 0 0 12 20v3l4-4-4-4v3Z',
  group: 'M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0 2c-2.7 0-8 1.3-8 4v3h16v-3c0-2.7-5.3-4-8-4Zm8 0c-.3 0-.7 0-1.1.1 1.3.9 2.1 2.1 2.1 3.9v3h7v-3c0-2.7-5.3-4-8-4Z',
}

const NAME_BY_MATERIAL: Record<string, string> = {
  ShoppingCart: 'shopping_cart',
  Receipt: 'receipt',
  ReceiptLong: 'receipt_long',
  Payments: 'payments',
  Inventory: 'inventory',
  Print: 'print',
  QrCode2: 'qr_code',
  QrCode: 'qr_code',
  Storefront: 'storefront',
  Person: 'person',
  Search: 'search',
  Add: 'add',
  Remove: 'remove',
  ArrowBack: 'arrow_back',
  Check: 'check',
  Warning: 'warning',
  ChevronRight: 'chevron_right',
  Notifications: 'notifications',
  Settings: 'settings',
  Lock: 'lock',
  CloudUpload: 'cloud_upload',
  Download: 'download',
  QrCodeScanner: 'scan',
  Refresh: 'refresh',
  Home: 'home',
  Dashboard: 'dashboard',
  TrendingUp: 'trending_up',
  Schedule: 'schedule',
  Sell: 'sell',
  PhotoCamera: 'camera',
  Folder: 'folder',
  Palette: 'palette',
  ContentCopy: 'copy',
  Fingerprint: 'fingerprint',
  Category: 'category',
  AutoFixHigh: 'wand',
  CloudOff: 'cloud_off',
  Bolt: 'bolt',
  Public: 'public',
  DataObject: 'data_object',
  ScreenshotMonitor: 'screenshot_monitor',
  Storage: 'database',
  Analytics: 'analytics',
  Vibration: 'haptics',
  VolumeUp: 'volume',
  Wallet: 'wallet',
  History: 'history',
  BarChart: 'bar_chart',
  Wifi: 'wifi',
  Memory: 'memory',
  Shield: 'shield',
  LocalGasStation: 'fuel',
  Bell: 'bell',
  Printer: 'printer',
  Qr2: 'qr',
  Functions: 'functions',
  SignalCellularAlt: 'signal',
  PointOfSale: 'point_of_sale',
  Close: 'close',
  AttachMoney: 'cash',
  LocationOn: 'location',
  DeleteOutline: 'delete',
  Image: 'photo',
  Clear: 'clear',
  ViewList: 'list',
  Edit: 'edit',
  CalendarMonth: 'calendar',
  Sync: 'sync',
  Groups: 'group',
}

export function IconGlyph({ reference, size = 20, color }: { reference: string; size?: number; color?: string }) {
  const icon: NativeIcon | null = findIcon(reference)
  const tone = color ?? '#CBD5E1'
  const path = icon ? (PATHS[icon.name] ?? PATHS[NAME_BY_MATERIAL[icon.material] ?? '']) : undefined
  const label = (icon?.name ?? reference.replace(/^icons:\/\/(native\/)?/, '')).slice(0, 2).toUpperCase()

  // The device answers an unresolved reference with `Icons.Default.FlashOn`, so a glyph the
  // preview does not draw is a bolt too — never a labelled chip the device would not show.
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={tone}
      aria-label={icon?.name ?? label}
      data-icon={icon?.name ?? ''}
      data-material={icon?.material ?? ''}
    >
      <title>{icon ? `${icon.name} · ${icon.material}` : `unknown icon "${reference}"`}</title>
      <path d={path ?? PATHS.bolt} />
    </svg>
  )
}
