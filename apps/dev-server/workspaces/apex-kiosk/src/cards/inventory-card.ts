import {
  BooleanVariable,
  DivGallery,
  DivImage,
  DivSolidBackground,
  DivText,
  NumberVariable,
  StringVariable,
  divCard,
  expression,
  matchParent,
  weighted,
} from '@divkitframework/jsonbuilder'
import { container, filterPill, formInput, headerBar, kpiCard, listBlock, setVar } from './shared.ts'

const variables = [
  new StringVariable({ name: 'owner.inv_filter', value: 'All' }),
  new StringVariable({ name: 'owner.inv_search', value: '' }),
  new StringVariable({ name: 'owner.inv_status', value: 'Live SQLite Inventory' }),
  new StringVariable({ name: 'owner.inventory_json', value: '[]' }),
  new NumberVariable({ name: 'owner.inventory_count', value: 0 }),
  new NumberVariable({ name: 'owner.inv_low_count', value: 0 }),
  new NumberVariable({ name: 'owner.inv_total_value', value: 0 }),
  new StringVariable({ name: 'owner.show_add_modal', value: 'closed' }),
  new StringVariable({ name: 'owner.edit_item_id', value: '' }),
  new StringVariable({ name: 'owner.new_item_name', value: '' }),
  new StringVariable({ name: 'owner.new_item_sku', value: '' }),
  new StringVariable({ name: 'owner.new_item_price', value: '' }),
  new StringVariable({ name: 'owner.new_item_qty', value: '' }),
  new StringVariable({ name: 'owner.new_item_image', value: '' }),
  new StringVariable({ name: 'owner.img_status', value: 'IDLE' }),
  new StringVariable({ name: 'owner.scan_status', value: 'IDLE' }),
  new BooleanVariable({ name: 'owner.inv_save_ok', value: false }),
  new StringVariable({ name: 'owner.inv_save_errors', value: '' }),
]

const refreshAllInventoryActions = (prefix: string) => [
  {
    log_id: `${prefix}_query_inv`,
    url: 'local-db://op/db.query',
    payload: { collection: 'inventory', sort: 'name', limit: 100, output: { _json: 'owner.inventory_json', _count: 'owner.inventory_count' } },
  },
  {
    log_id: `${prefix}_query_low`,
    url: 'local-db://op/db.query',
    payload: { collection: 'inventory', where: { stock: { $lte: 5 } }, limit: 100, output: { _count: 'owner.inv_low_count' } },
  },
  {
    log_id: `${prefix}_query_value`,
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
  },
  {
    log_id: `${prefix}_sync_pos`,
    url: 'local-db://op/db.query',
    payload: { collection: 'inventory', sort: 'name', limit: 50, output: { _json: 'owner.catalog_json', _count: 'owner.catalog_count' } },
  },
]

const invFilterQuery = (modeValue: string, where?: Record<string, unknown>) => ({
  log_id: `inv_filter_query_${modeValue}`,
  url: 'local-db://op/db.query',
  payload: {
    collection: 'inventory',
    ...(where ? { where } : {}),
    sort: 'name',
    limit: 100,
    output: { _json: 'owner.inventory_json', _count: 'owner.inventory_count' },
  },
})

const invSearchActions = (logId: string) => [
  setVar(`sync_${logId}`, 'owner.inv_search', expression('@{owner.inv_search}')),
  {
    log_id: logId,
    url: 'local-db://op/db.query',
    payload: {
      collection: 'inventory',
      where: {
        $or: [
          { name: { $contains: '@{owner.inv_search}' } },
          { sku: { $contains: '@{owner.inv_search}' } },
          { barcode: { $contains: '@{owner.inv_search}' } },
        ],
      },
      sort: 'name',
      limit: 100,
      output: { _json: 'owner.inventory_json', _count: 'owner.inventory_count' },
    },
  },
]

const inventoryRowCard = container({
  orientation: 'vertical',
  width: matchParent(),
  background: [new DivSolidBackground({ color: '#FFFFFF' })],
  border: { corner_radius: 14, stroke: { color: '#E2E8F0', width: 1 } },
  paddings: { top: 12, bottom: 12, left: 12, right: 12 },
  items: [
    container({
      orientation: 'horizontal',
      width: matchParent(),
      content_alignment_vertical: 'center',
      items: [
        new DivImage({
          image_url: expression('@{item.photo_url}'),
          placeholder_color: '#E2E8F0',
          width: { type: 'fixed', value: 54 },
          height: { type: 'fixed', value: 54 },
          border: { corner_radius: 10 },
          margins: { right: 10 },
          visibility: expression("@{item.photo_url != '' ? 'visible' : 'gone'}"),
        }),
        container({
          orientation: 'vertical',
          width: weighted(1),
          margins: { right: 8 },
          actions: [
            setVar('edit_item_id', 'owner.edit_item_id', expression('@{item.id}')),
            setVar('edit_item_name', 'owner.new_item_name', expression('@{item.name}')),
            setVar('edit_item_sku', 'owner.new_item_sku', expression('@{item.sku}')),
            setVar('edit_item_price', 'owner.new_item_price', expression('@{toString(item.price)}')),
            setVar('edit_item_qty', 'owner.new_item_qty', expression('@{toString(toInteger(item.stock))}')),
            setVar('edit_item_img', 'owner.new_item_image', expression('@{item.photo_url}')),
            setVar('edit_clear_err', 'owner.inv_save_errors', ''),
            setVar('edit_open_modal', 'owner.show_add_modal', 'open'),
          ],
          items: [
            new DivText({ text: expression('@{item.name}'), font_size: 14, font_weight: 'bold', text_color: '#0F172A', max_lines: 1 }),
            new DivText({ text: expression('@{item.sku} • $@{item.price}'), font_size: 11, text_color: '#64748B', margins: { top: 2, bottom: 6 }, max_lines: 1 }),
            container({
              width: { type: 'wrap_content' },
              border: { corner_radius: 6 },
              paddings: { left: 8, right: 8, top: 3, bottom: 3 },
              background: [{ type: 'solid', color: expression("@{item.stock == 0 ? '#FEE2E2' : (item.stock <= 5 ? '#FEF3C7' : '#DCFCE7')}") }],
              items: [
                new DivText({
                  text: expression("@{item.stock == 0 ? 'OUT OF STOCK' : (item.stock <= 5 ? 'LOW STOCK' : 'IN STOCK')}"),
                  font_size: 10,
                  font_weight: 'bold',
                  width: { type: 'wrap_content' },
                  text_color: expression("@{item.stock == 0 ? '#DC2626' : (item.stock <= 5 ? '#B45309' : '#15803D')}"),
                }),
              ],
            }),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: { type: 'wrap_content' },
          content_alignment_vertical: 'center',
          items: [
            container({
              width: { type: 'fixed', value: 28 },
              height: { type: 'fixed', value: 28 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 8 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                {
                  log_id: 'inv_dec_stock',
                  url: 'local-db://op/db.update',
                  payload: { collection: 'inventory', id: '@{item.id}', data: { stock: '@{item.stock > 0 ? item.stock - 1 : 0}' } },
                },
                ...refreshAllInventoryActions('inv_dec'),
              ],
              items: [new DivText({ text: '-', font_size: 16, font_weight: 'bold', text_color: '#475569', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
            new DivText({
              text: expression('@{toInteger(item.stock)}'),
              font_size: 14,
              font_weight: 'bold',
              text_color: '#0F172A',
              width: { type: 'fixed', value: 28 },
              text_alignment_horizontal: 'center',
            }),
            container({
              width: { type: 'fixed', value: 28 },
              height: { type: 'fixed', value: 28 },
              background: [new DivSolidBackground({ color: '#0F172A' })],
              border: { corner_radius: 8 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                {
                  log_id: 'inv_inc_stock',
                  url: 'local-db://op/db.update',
                  payload: { collection: 'inventory', id: '@{item.id}', data: { stock: '@{item.stock + 1}' } },
                },
                ...refreshAllInventoryActions('inv_inc'),
              ],
              items: [new DivText({ text: '+', font_size: 16, font_weight: 'bold', text_color: '#FFFFFF', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
      ],
    }),
    container({ width: matchParent(), height: { type: 'fixed', value: 1 }, background: [new DivSolidBackground({ color: '#F1F5F9' })], margins: { top: 10, bottom: 8 } }),
    container({
      orientation: 'horizontal',
      width: matchParent(),
      content_alignment_vertical: 'center',
      items: [
        new DivText({ text: expression('Tap card to edit • SKU @{item.sku}'), font_size: 11, text_color: '#64748B', width: weighted(1) }),
        container({
          width: { type: 'wrap_content' },
          background: [new DivSolidBackground({ color: '#EFF6FF' })],
          border: { corner_radius: 6 },
          paddings: { left: 10, right: 10, top: 5, bottom: 5 },
          margins: { right: 6 },
          actions: [
            { log_id: 'inv_restock_5', url: 'local-db://op/db.update', payload: { collection: 'inventory', id: '@{item.id}', data: { stock: '@{item.stock + 5}' } } },
            setVar('inv_restock_status', 'owner.inv_status', expression("@{'Restocked +5 ' + item.name}")),
            ...refreshAllInventoryActions('inv_restock'),
          ],
          items: [new DivText({ text: '+5 Restock', font_size: 11, font_weight: 'bold', text_color: '#2563EB' })],
        }),
        container({
          width: { type: 'wrap_content' },
          background: [new DivSolidBackground({ color: '#FEE2E2' })],
          border: { corner_radius: 6 },
          paddings: { left: 10, right: 10, top: 5, bottom: 5 },
          actions: [
            { log_id: 'inv_delete_item', url: 'local-db://op/db.delete', payload: { collection: 'inventory', id: '@{item.id}' } },
            setVar('inv_delete_status', 'owner.inv_status', expression("@{'Deleted ' + item.name}")),
            ...refreshAllInventoryActions('inv_del'),
          ],
          items: [new DivText({ text: 'Delete', font_size: 11, font_weight: 'bold', text_color: '#DC2626' })],
        }),
      ],
    }),
  ],
})

const mainInventoryLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#F8FAFC' })],
  items: [
    headerBar(
      'Inventory Control',
      expression('@{owner.inv_status}'),
      container({
        orientation: 'horizontal',
        width: { type: 'wrap_content' },
        background: [new DivSolidBackground({ color: '#2563EB' })],
        border: { corner_radius: 10 },
        paddings: { left: 12, right: 12, top: 8, bottom: 8 },
        content_alignment_vertical: 'center',
        actions: [
          setVar('new_clear_id', 'owner.edit_item_id', ''),
          setVar('new_clear_name', 'owner.new_item_name', ''),
          setVar('new_clear_sku', 'owner.new_item_sku', ''),
          setVar('new_clear_price', 'owner.new_item_price', ''),
          setVar('new_clear_qty', 'owner.new_item_qty', ''),
          setVar('new_clear_img', 'owner.new_item_image', ''),
          setVar('new_clear_err', 'owner.inv_save_errors', ''),
          setVar('open_add_item_modal', 'owner.show_add_modal', 'open'),
        ],
        items: [new DivText({ text: '+ Add Item', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', width: { type: 'wrap_content' } })],
      }),
    ),
    new DivGallery({
      orientation: 'vertical',
      width: matchParent(),
      height: weighted(1),
      paddings: { top: 14, bottom: 10, left: 12, right: 12 },
      items: [
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 12 },
          items: [
            kpiCard('SKUS SHOWN', expression('@{toInteger(owner.inventory_count)} items')),
            container({ width: { type: 'fixed', value: 10 } }),
            kpiCard('NEEDS RESTOCK', expression('@{toInteger(owner.inv_low_count)} alerts'), '#DC2626', '#DC2626', '#FECACA'),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 10 },
          items: [
            filterPill('inv_filter', 'owner.inv_filter', 'All Items', 'All', invFilterQuery('All')),
            container({ width: { type: 'fixed', value: 8 } }),
            filterPill('inv_filter', 'owner.inv_filter', 'Low / Out', 'Low', invFilterQuery('Low', { stock: { $lte: 5 } })),
            container({ width: { type: 'fixed', value: 8 } }),
            filterPill('inv_filter', 'owner.inv_filter', 'Healthy', 'Healthy', invFilterQuery('Healthy', { stock: { $gt: 5 } })),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 12 },
          content_alignment_vertical: 'center',
          items: [
            formInput('inv_search_input', 'owner.inv_search', 'Filter inventory by name or SKU', 'single_line_text', weighted(1), invSearchActions('inv_search_blur')),
            container({
              width: { type: 'wrap_content' },
              height: { type: 'fixed', value: 40 },
              margins: { left: 8 },
              paddings: { left: 14, right: 14 },
              background: [new DivSolidBackground({ color: '#0F172A' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: invSearchActions('inv_search_tap'),
              items: [new DivText({ text: 'Find', font_size: 12, font_weight: 'bold', text_color: '#FFFFFF' })],
            }),
          ],
        }),
        listBlock('owner.inventory_json', inventoryRowCard, 10, 'No inventory items match this filter'),
      ],
    }),
    container({
      orientation: 'horizontal',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { stroke: { color: '#E2E8F0', width: 1 } },
      paddings: { top: 14, bottom: 14, left: 16, right: 16 },
      content_alignment_vertical: 'center',
      items: [
        new DivText({ text: 'Total Stock Value', font_size: 13, font_weight: 'bold', text_color: '#64748B', width: weighted(1) }),
        new DivText({
          text: expression('$@{round(owner.inv_total_value * 100) / 100}'),
          font_size: 19,
          font_weight: 'bold',
          text_color: '#059669',
          width: { type: 'wrap_content' },
        }),
      ],
    }),
  ],
})

const addItemModalLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{owner.show_add_modal == 'open' ? 'visible' : 'gone'}"),
  items: [
    container({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 18, left: 16, right: 16 },
      items: [
        container({
          orientation: 'horizontal',
          width: matchParent(),
          content_alignment_vertical: 'center',
          margins: { bottom: 14 },
          items: [
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: expression("@{owner.edit_item_id == '' ? 'Add New Item' : 'Edit Item'}"), font_size: 17, font_weight: 'bold', text_color: '#0F172A' }),
                new DivText({ text: 'Saved directly to SQLite inventory', font_size: 12, text_color: '#64748B', margins: { top: 2 } }),
              ],
            }),
            container({
              width: { type: 'fixed', value: 30 },
              height: { type: 'fixed', value: 30 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 15 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('close_modal_x', 'owner.show_add_modal', 'closed')],
              items: [new DivText({ text: '✕', font_size: 13, font_weight: 'bold', text_color: '#475569', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
        new DivText({ text: 'PRODUCT NAME', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 6 } }),
        formInput('input_item_name', 'owner.new_item_name', 'e.g. Kenya AA Beans'),
        new DivText({ text: 'PRODUCT IMAGE', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 12, bottom: 6 } }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          content_alignment_vertical: 'center',
          items: [
            container({
              width: { type: 'fixed', value: 56 },
              height: { type: 'fixed', value: 56 },
              background: [new DivSolidBackground({ color: '#F8FAFC' })],
              border: { corner_radius: 10, stroke: { color: '#CBD5E1', width: 1 } },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              items: [
                new DivImage({
                  image_url: expression('@{owner.new_item_image}'),
                  width: matchParent(),
                  height: matchParent(),
                  border: { corner_radius: 10 },
                  scale: 'fill',
                  visibility: expression("@{owner.new_item_image != '' ? 'visible' : 'gone'}"),
                }),
                new DivImage({
                  image_url: 'icons://native/photo',
                  tint_color: '#94A3B8',
                  width: { type: 'fixed', value: 22 },
                  height: { type: 'fixed', value: 22 },
                  visibility: expression("@{owner.new_item_image == '' ? 'visible' : 'gone'}"),
                }),
              ],
            }),
            container({ width: { type: 'fixed', value: 10 } }),
            container({
              orientation: 'horizontal',
              width: weighted(1),
              height: { type: 'fixed', value: 56 },
              background: [new DivSolidBackground({ color: '#EFF6FF' })],
              border: { corner_radius: 10, stroke: { color: '#BFDBFE', width: 1 } },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                {
                  log_id: 'modal_pick_image',
                  url: 'tools://image-manipulation/resize',
                  payload: { options: { max_dimension: '512', camera: 'true' }, output: { uri: 'owner.new_item_image', status: 'owner.img_status' } },
                },
              ],
              items: [
                new DivImage({ image_url: 'icons://native/photo', tint_color: '#2563EB', width: { type: 'fixed', value: 20 }, height: { type: 'fixed', value: 20 }, margins: { right: 8 } }),
                new DivText({ text: 'Choose Image', font_size: 13, font_weight: 'bold', text_color: '#2563EB' }),
              ],
            }),
          ],
        }),
        new DivText({ text: 'SKU / BARCODE', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 12, bottom: 6 } }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          content_alignment_vertical: 'center',
          items: [
            formInput('input_item_sku', 'owner.new_item_sku', 'e.g. SKU-502', 'single_line_text', weighted(1)),
            container({ width: { type: 'fixed', value: 8 } }),
            container({
              width: { type: 'fixed', value: 40 },
              height: { type: 'fixed', value: 40 },
              background: [new DivSolidBackground({ color: '#EFF6FF' })],
              border: { corner_radius: 10, stroke: { color: '#BFDBFE', width: 1 } },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                {
                  log_id: 'modal_scan_barcode',
                  url: 'tools://scan/scan',
                  payload: { options: { target_format: 'both', camera: 'true' }, output: { raw_value: 'owner.new_item_sku', status: 'owner.scan_status' } },
                },
              ],
              items: [new DivImage({ image_url: 'icons://native/scan', tint_color: '#2563EB', width: { type: 'fixed', value: 20 }, height: { type: 'fixed', value: 20 } })],
            }),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 12 },
          items: [
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'PRICE ($)', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 6 } }),
                formInput('input_item_price', 'owner.new_item_price', 'e.g. 4.50', 'number'),
              ],
            }),
            container({ width: { type: 'fixed', value: 10 } }),
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'STOCK QTY', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 6 } }),
                formInput('input_item_qty', 'owner.new_item_qty', 'e.g. 12', 'number'),
              ],
            }),
          ],
        }),
        new DivText({
          text: expression('@{owner.inv_save_errors}'),
          font_size: 11,
          text_color: '#DC2626',
          margins: { top: 8 },
          visibility: expression("@{owner.inv_save_errors != '' && owner.inv_save_errors != '{}' ? 'visible' : 'gone'}"),
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 16 },
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('cancel_add_item', 'owner.show_add_modal', 'closed')],
              items: [new DivText({ text: 'Cancel', font_size: 13, font_weight: 'bold', text_color: '#475569', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
            container({ width: { type: 'fixed', value: 10 } }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#2563EB' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                setVar('sync_item_name', 'owner.new_item_name', expression('@{owner.new_item_name}')),
                setVar('sync_item_sku', 'owner.new_item_sku', expression('@{owner.new_item_sku}')),
                setVar('sync_item_price', 'owner.new_item_price', expression('@{owner.new_item_price}')),
                setVar('sync_item_qty', 'owner.new_item_qty', expression('@{owner.new_item_qty}')),
                {
                  log_id: 'inv_upsert_item',
                  url: 'local-db://op/db.upsert',
                  payload: {
                    collection: 'inventory',
                    id: '@{owner.edit_item_id}',
                    data: {
                      sku: '@{owner.new_item_sku}',
                      name: '@{owner.new_item_name}',
                      price: '@{toNumber(owner.new_item_price)}',
                      stock: '@{toInteger(owner.new_item_qty)}',
                      barcode: '@{owner.new_item_sku}',
                      code: '@{owner.new_item_sku}',
                      photo_url:
                        "@{owner.new_item_image == '' ? 'https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?w=150&h=150&fit=crop' : owner.new_item_image}",
                    },
                    output: { ok: 'owner.inv_save_ok', errors_json: 'owner.inv_save_errors' },
                  },
                },
                ...refreshAllInventoryActions('inv_save'),
                setVar(
                  'inv_save_status',
                  'owner.inv_status',
                  expression("@{owner.new_item_name != '' && owner.new_item_sku != '' ? 'Saved ' + owner.new_item_name : owner.inv_status}"),
                ),
                setVar(
                  'inv_save_close',
                  'owner.show_add_modal',
                  expression("@{owner.new_item_name != '' && owner.new_item_sku != '' ? 'closed' : 'open'}"),
                ),
              ],
              items: [new DivText({ text: 'Save Item', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
      ],
    }),
  ],
})

export const inventoryCard = divCard({}, {
  log_id: 'styled_inventory_card',
  variables,
  states: [{ state_id: 0, div: container({ orientation: 'overlap', width: matchParent(), height: matchParent(), items: [mainInventoryLayer, addItemModalLayer] }) }],
})