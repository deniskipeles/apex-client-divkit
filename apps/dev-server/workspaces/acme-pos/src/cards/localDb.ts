import { DivContainer, DivInput, DivText } from '@divkitframework/jsonbuilder'
import type { DivNode } from '../../../core/kit/div.ts'

/** Equal-width cells in rows of two: `DivGrid` has no DivKit equivalent. */
const tileGrid = (cells: any[], columns: number): any[] => {
  const rows: any[] = []
  for (let i = 0; i < cells.length; i += columns) {
    rows.push(
      new DivContainer({
        orientation: 'horizontal',
        item_spacing: 8,
        items: cells.slice(i, i + columns).map((cell) =>
          new DivContainer({ width: { type: 'match_parent', weight: 1 } as any, items: [cell] } as any)),
      } as any),
    )
  }
  return rows
}

export const localDbCard: DivNode = new DivContainer({
  "orientation": "vertical",
  "background": [{"type": "solid", "color": "#071221"}],
  "corner_radius": 14,
  "paddings": {
    "left": 14,
    "right": 14,
    "top": 14,
    "bottom": 14,
  },
  "border": {
    "corner_radius": 14,
    "stroke": {
      "color": "#0284C7",
      "width": 2,
    },
  },
  "items": [
    new DivContainer({
      "orientation": "vertical",
      "background": [{"type": "solid", "color": "#0F2744"}],
      "corner_radius": 12,
      "paddings": {
        "left": 14,
        "right": 14,
        "top": 12,
        "bottom": 12,
      },
      "border": {
        "corner_radius": 12,
        "stroke": {
          "color": "#1E40AF",
          "width": 1,
        },
      },
      "items": [
        new DivContainer({
          "orientation": "horizontal",
          "content_alignment_vertical": "center",
          "items": [
            new DivText({
              "text": "🗄️  SQLITE DATA PLANE  —  local-db://op/*",
              "font_size": 15,
              "font_weight": "bold",
              "text_color": "#38BDF8",
              "weight": 1,
            } as any),
          ],
        } as any),
        new DivText({
          "text": "Workspace: acme_pos  •  Schema v4  •  PRAGMA foreign_keys = ON",
          "font_size": 11,
          "text_color": "#64748B",
          "font_family": "monospace",
          "margins": {
            "top": 4,
          },
        } as any),
        new DivText({
          "text": "Orders: @{user.order_count}  •  Catalog: @{user.catalog_count}  •  Last Row: #@{user.last_order_id}",
          "font_size": 12,
          "text_color": "#94A3B8",
          "font_family": "monospace",
          "margins": {
            "top": 4,
          },
        } as any),
      ],
    } as any),
    new DivContainer({
      "orientation": "horizontal",
      "item_spacing": 8,
      "margins": {
        "top": 10,
      },
      "items": [
        new DivContainer({
          "orientation": "vertical",
          "weight": 1,
          "background": [{"type": "solid", "color": "#0C1F3A"}],
          "corner_radius": 10,
          "paddings": {
            "left": 10,
            "right": 10,
            "top": 10,
            "bottom": 10,
          },
          "border": {
            "corner_radius": 10,
            "stroke": {
              "color": "#1E3A5F",
              "width": 1,
            },
          },
          "content_alignment_horizontal": "center",
          "items": [
            new DivText({
              "text": "@{user.order_count}",
              "font_size": 24,
              "font_weight": "bold",
              "text_color": "#38BDF8",
              "text_alignment_horizontal": "center",
            } as any),
            new DivText({
              "text": "ORDERS",
              "font_size": 10,
              "text_color": "#64748B",
              "font_weight": "bold",
              "text_alignment_horizontal": "center",
              "margins": {
                "top": 2,
              },
            } as any),
          ],
        } as any),
        new DivContainer({
          "orientation": "vertical",
          "weight": 1,
          "background": [{"type": "solid", "color": "#0C1F3A"}],
          "corner_radius": 10,
          "paddings": {
            "left": 10,
            "right": 10,
            "top": 10,
            "bottom": 10,
          },
          "border": {
            "corner_radius": 10,
            "stroke": {
              "color": "#064E3B",
              "width": 1,
            },
          },
          "content_alignment_horizontal": "center",
          "items": [
            new DivText({
              "text": "@{user.catalog_count}",
              "font_size": 24,
              "font_weight": "bold",
              "text_color": "#34D399",
              "text_alignment_horizontal": "center",
            } as any),
            new DivText({
              "text": "SKUs IN DB",
              "font_size": 10,
              "text_color": "#64748B",
              "font_weight": "bold",
              "text_alignment_horizontal": "center",
              "margins": {
                "top": 2,
              },
            } as any),
          ],
        } as any),
        new DivContainer({
          "orientation": "vertical",
          "weight": 1,
          "background": [{"type": "solid", "color": "#0C1F3A"}],
          "corner_radius": 10,
          "paddings": {
            "left": 10,
            "right": 10,
            "top": 10,
            "bottom": 10,
          },
          "border": {
            "corner_radius": 10,
            "stroke": {
              "color": "#78350F",
              "width": 1,
            },
          },
          "content_alignment_horizontal": "center",
          "items": [
            new DivText({
              "text": "#@{user.last_order_id}",
              "font_size": 24,
              "font_weight": "bold",
              "text_color": "#FBBF24",
              "text_alignment_horizontal": "center",
            } as any),
            new DivText({
              "text": "LAST ROW #",
              "font_size": 10,
              "text_color": "#64748B",
              "font_weight": "bold",
              "text_alignment_horizontal": "center",
              "margins": {
                "top": 2,
              },
            } as any),
          ],
        } as any),
      ],
    } as any),
    new DivText({
      "text": "🛒  QUICK-SALE CATALOG  (db.insert → orders)",
      "font_size": 11,
      "font_weight": "bold",
      "text_color": "#94A3B8",
      "margins": {
        "top": 14,
        "bottom": 6,
      },
    } as any),
    ...tileGrid([
        {
          "type": "button",
          "text": "Wagyu Smash Burger\n$16.50  •  ACM-101",
          "font_size": 13,
          "font_weight": "bold",
          "text_color": "#F0F9FF",
          "background_color": "#0C4A6E",
          "corner_radius": 10,
          "paddings": {
            "left": 12,
            "right": 12,
            "top": 12,
            "bottom": 12,
          },
          "actions": [
            {
              "type": "action",
              "url": "local-db://op/db.insert",
              "payload": {
                "table": "orders",
                "values": {
                  "item_name": "Wagyu Smash Burger",
                  "sku": "ACM-101",
                  "price": "16.50",
                  "qty": "1",
                  "terminal_id": "POS-TERM-01",
                  "status": "OPEN",
                },
                "output": {
                  "id": "user.last_order_id",
                },
              },
            },
            {
              "type": "action",
              "url": "local-db://op/db.query",
              "payload": {
                "table": "orders",
                "order_by": "id",
                "limit": 50,
                "output": {
                  "_json": "user.orders_json",
                },
                "json_list_var": "user.orders_json",
              },
            },
            {
              "type": "action",
              "url": "local-db://op/db.count",
              "payload": {
                "table": "orders",
                "output": {
                  "count": "user.order_count",
                },
              },
            },
          ],
        },
        {
          "type": "button",
          "text": "Truffle Parmesan Fries\n$8.00  •  ACM-102",
          "font_size": 13,
          "font_weight": "bold",
          "text_color": "#F0FFF4",
          "background_color": "#064E3B",
          "corner_radius": 10,
          "paddings": {
            "left": 12,
            "right": 12,
            "top": 12,
            "bottom": 12,
          },
          "actions": [
            {
              "type": "action",
              "url": "local-db://op/db.insert",
              "payload": {
                "table": "orders",
                "values": {
                  "item_name": "Truffle Parmesan Fries",
                  "sku": "ACM-102",
                  "price": "8.00",
                  "qty": "1",
                  "terminal_id": "POS-TERM-01",
                  "status": "OPEN",
                },
                "output": {
                  "id": "user.last_order_id",
                },
              },
            },
            {
              "type": "action",
              "url": "local-db://op/db.query",
              "payload": {
                "table": "orders",
                "order_by": "id",
                "limit": 50,
                "output": {
                  "_json": "user.orders_json",
                },
                "json_list_var": "user.orders_json",
              },
            },
            {
              "type": "action",
              "url": "local-db://op/db.count",
              "payload": {
                "table": "orders",
                "output": {
                  "count": "user.order_count",
                },
              },
            },
          ],
        },
        {
          "type": "button",
          "text": "Artisan Cold Brew\n$5.50  •  ACM-204",
          "font_size": 13,
          "font_weight": "bold",
          "text_color": "#EEF2FF",
          "background_color": "#312E81",
          "corner_radius": 10,
          "paddings": {
            "left": 12,
            "right": 12,
            "top": 12,
            "bottom": 12,
          },
          "actions": [
            {
              "type": "action",
              "url": "local-db://op/db.insert",
              "payload": {
                "table": "orders",
                "values": {
                  "item_name": "Artisan Cold Brew",
                  "sku": "ACM-204",
                  "price": "5.50",
                  "qty": "1",
                  "terminal_id": "POS-TERM-01",
                  "status": "OPEN",
                },
                "output": {
                  "id": "user.last_order_id",
                },
              },
            },
            {
              "type": "action",
              "url": "local-db://op/db.query",
              "payload": {
                "table": "orders",
                "order_by": "id",
                "limit": 50,
                "output": {
                  "_json": "user.orders_json",
                },
                "json_list_var": "user.orders_json",
              },
            },
            {
              "type": "action",
              "url": "local-db://op/db.count",
              "payload": {
                "table": "orders",
                "output": {
                  "count": "user.order_count",
                },
              },
            },
          ],
        },
        {
          "type": "button",
          "text": "Wood-Fired Margherita\n$18.00  •  ACM-109",
          "font_size": 13,
          "font_weight": "bold",
          "text_color": "#FFFBEB",
          "background_color": "#78350F",
          "corner_radius": 10,
          "paddings": {
            "left": 12,
            "right": 12,
            "top": 12,
            "bottom": 12,
          },
          "actions": [
            {
              "type": "action",
              "url": "local-db://op/db.insert",
              "payload": {
                "table": "orders",
                "values": {
                  "item_name": "Wood-Fired Margherita",
                  "sku": "ACM-109",
                  "price": "18.00",
                  "qty": "1",
                  "terminal_id": "POS-TERM-01",
                  "status": "OPEN",
                },
                "output": {
                  "id": "user.last_order_id",
                },
              },
            },
            {
              "type": "action",
              "url": "local-db://op/db.query",
              "payload": {
                "table": "orders",
                "order_by": "id",
                "limit": 50,
                "output": {
                  "_json": "user.orders_json",
                },
                "json_list_var": "user.orders_json",
              },
            },
            {
              "type": "action",
              "url": "local-db://op/db.count",
              "payload": {
                "table": "orders",
                "output": {
                  "count": "user.order_count",
                },
              },
            },
          ],
        },
    ], 2),
    new DivText({
      "text": "CUSTOM LINE ITEM",
      "font_size": 11,
      "font_weight": "bold",
      "text_color": "#94A3B8",
      "margins": {
        "top": 14,
        "bottom": 6,
      },
    } as any),
    new DivContainer({
      "orientation": "vertical",
      "background": [{"type": "solid", "color": "#0F172A"}],
      "corner_radius": 10,
      "paddings": {
        "left": 12,
        "right": 12,
        "top": 12,
        "bottom": 12,
      },
      "border": {
        "corner_radius": 10,
        "stroke": {
          "color": "#1E293B",
          "width": 1,
        },
      },
      "item_spacing": 8,
      "items": [
        new DivContainer({
          "orientation": "horizontal",
          "item_spacing": 8,
          "items": [
            new DivInput({
              "weight": 1,
              "text_variable": "user.custom_item_name",
              "hint_text": "Item name…",
              "hint_text_color": "#475569",
              "text_color": "#F8FAFC",
              "background": [{"type": "solid", "color": "#1E293B"}],
              "corner_radius": 8,
              "paddings": {
                "left": 10,
                "right": 10,
                "top": 10,
                "bottom": 10,
              },
              "font_size": 13,
            } as any),
            new DivInput({
              "weight": 0.5,
              "text_variable": "user.custom_item_price",
              "hint_text": "Price ($)",
              "hint_text_color": "#475569",
              "text_color": "#F8FAFC",
              "background": [{"type": "solid", "color": "#1E293B"}],
              "corner_radius": 8,
              "paddings": {
                "left": 10,
                "right": 10,
                "top": 10,
                "bottom": 10,
              },
              "font_size": 13,
              "keyboard_type": "number",
            } as any),
          ],
        } as any),
        {
          "type": "button",
          "text": "+ Insert @{user.custom_item_name} at $@{user.custom_item_price}",
          "icon": "add",
          "font_size": 13,
          "font_weight": "bold",
          "text_color": "#F0F9FF",
          "background_color": "#0369A1",
          "corner_radius": 8,
          "paddings": {
            "left": 12,
            "right": 12,
            "top": 10,
            "bottom": 10,
          },
          "actions": [
            {
              "type": "action",
              "url": "local-db://op/db.insert",
              "payload": {
                "table": "orders",
                "values": {
                  "item_name": "@{user.custom_item_name}",
                  "sku": "CUSTOM-SKU",
                  "price": "@{user.custom_item_price}",
                  "qty": "1",
                  "terminal_id": "POS-TERM-01",
                  "status": "OPEN",
                },
                "output": {
                  "id": "user.last_order_id",
                },
              },
            },
            {
              "type": "action",
              "url": "local-db://op/db.query",
              "payload": {
                "table": "orders",
                "order_by": "id",
                "limit": 50,
                "output": {
                  "_json": "user.orders_json",
                },
                "json_list_var": "user.orders_json",
              },
            },
            {
              "type": "action",
              "url": "local-db://op/db.count",
              "payload": {
                "table": "orders",
                "output": {
                  "count": "user.order_count",
                },
              },
            },
          ],
        },
      ],
    } as any),
    new DivText({
      "text": "LIVE ORDER LEDGER",
      "font_size": 11,
      "font_weight": "bold",
      "text_color": "#94A3B8",
      "margins": {
        "top": 14,
        "bottom": 6,
      },
    } as any),
    new DivContainer({
      "orientation": "horizontal",
      "item_spacing": 8,
      "margins": {
        "bottom": 8,
      },
      "items": [
        {
          "type": "button",
          "weight": 1,
          "text": "Refresh",
          "icon": "refresh",
          "font_size": 13,
          "font_weight": "bold",
          "text_color": "#BAE6FD",
          "background_color": "#1E3A5F",
          "corner_radius": 8,
          "paddings": {
            "left": 12,
            "right": 12,
            "top": 10,
            "bottom": 10,
          },
          "actions": [
            {
              "type": "action",
              "url": "local-db://op/db.query",
              "payload": {
                "table": "orders",
                "order_by": "id",
                "limit": 50,
                "output": {
                  "_json": "user.orders_json",
                },
                "json_list_var": "user.orders_json",
              },
            },
            {
              "type": "action",
              "url": "local-db://op/db.count",
              "payload": {
                "table": "orders",
                "output": {
                  "count": "user.order_count",
                },
              },
            },
          ],
        },
      ],
    } as any),
    {
      "type": "json_list",
      "data_var": "user.orders_json",
      "empty_text": "No active orders — tap a catalog item above to insert one",
      "item_spacing": 6,
      "row_card": new DivContainer({
        "orientation": "horizontal",
        "background": [{"type": "solid", "color": "#0F172A"}],
        "corner_radius": 10,
        "paddings": {
          "left": 12,
          "right": 8,
          "top": 10,
          "bottom": 10,
        },
        "border": {
          "corner_radius": 10,
          "stroke": {
            "color": "#1E3A5F",
            "width": 1,
          },
        },
        "content_alignment_vertical": "center",
        "item_spacing": 8,
        "items": [
          new DivContainer({
            "orientation": "vertical",
            "weight": 1,
            "items": [
              new DivText({
                "text": "#@{item.id}  @{item.item_name}",
                "font_size": 14,
                "font_weight": "bold",
                "text_color": "#F8FAFC",
              } as any),
              new DivText({
                "text": "SKU: @{item.sku}  •  $@{item.price} × @{item.qty}  •  @{item.status}",
                "font_size": 12,
                "text_color": "#94A3B8",
                "font_family": "monospace",
                "margins": {
                  "top": 2,
                },
              } as any),
            ],
          } as any),
          {
            "type": "button",
            "weight": 0.38,
            "text": "Void",
            "icon": "delete",
            "font_size": 12,
            "font_weight": "bold",
            "text_color": "#FCA5A5",
            "background_color": "#450A0A",
            "corner_radius": 8,
            "paddings": {
              "left": 10,
              "right": 10,
              "top": 8,
              "bottom": 8,
            },
            "actions": [
              {
                "type": "action",
                "url": "local-db://op/db.delete",
                "payload": {
                  "table": "orders",
                  "id": "@{item.id}",
                  "output": {
                    "count": "user.last_deleted_count",
                  },
                },
              },
              {
                "type": "action",
                "url": "local-db://op/db.query",
                "payload": {
                  "table": "orders",
                  "order_by": "id",
                  "limit": 50,
                  "output": {
                    "_json": "user.orders_json",
                  },
                  "json_list_var": "user.orders_json",
                },
              },
              {
                "type": "action",
                "url": "local-db://op/db.count",
                "payload": {
                  "table": "orders",
                  "output": {
                    "count": "user.order_count",
                  },
                },
              },
            ],
          },
        ],
      } as any),
    },
    new DivText({
      "text": "🔍  SCHEMA INTROSPECTION",
      "font_size": 11,
      "font_weight": "bold",
      "text_color": "#94A3B8",
      "margins": {
        "top": 14,
        "bottom": 6,
      },
    } as any),
    new DivContainer({
      "orientation": "horizontal",
      "item_spacing": 8,
      "items": [
        {
          "type": "button",
          "weight": 1,
          "text": "List Collections",
          "icon": "stock",
          "font_size": 13,
          "font_weight": "bold",
          "text_color": "#BAE6FD",
          "background_color": "#1C3A5E",
          "corner_radius": 8,
          "paddings": {
            "left": 12,
            "right": 12,
            "top": 10,
            "bottom": 10,
          },
          "action": {
            "type": "action",
            "url": "local-db://op/db.list_collections",
            "payload": {
              "output": {
                "_json": "user.orders_json",
              },
            },
          },
        },
        {
          "type": "button",
          "weight": 1,
          "text": "Count Orders",
          "icon": "numbers",
          "font_size": 13,
          "font_weight": "bold",
          "text_color": "#C4B5FD",
          "background_color": "#1C2E5E",
          "corner_radius": 8,
          "paddings": {
            "left": 12,
            "right": 12,
            "top": 10,
            "bottom": 10,
          },
          "action": {
            "type": "action",
            "url": "local-db://op/db.count",
            "payload": {
              "table": "orders",
              "output": {
                "count": "user.order_count",
              },
            },
          },
        },
      ],
    } as any),
  ],
} as any)
