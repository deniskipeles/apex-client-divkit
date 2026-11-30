import { DivCustom } from '@divkitframework/jsonbuilder'
import type { DivNode } from '../../../core/kit/div.ts'

export const sduiChartCard: DivNode = new DivCustom({
  "custom_type": "sdui_chart",
  "id": "onfly_chart_bar_orders",
  "custom_props": {
    "chart_type": "bar",
    "title": "LIVE REVENUE BY SKU (POS-TERM-01)",
    "subtitle": "Live revenue per SKU from today's orders",
    "data_var": "user.orders_json",
    "label_field": "sku",
    "value_field": "price",
    "value_prefix": "$",
    "value_suffix": "",
    "accent_color": "#0284C7",
    "height": 210,
    "show_grid": true,
    "show_legend": true,
    "interactive": true,
  },
} as any)
