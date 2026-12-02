import { DivContainer, DivImage, DivText } from '@divkitframework/jsonbuilder'
import type { DivNode } from '../../../core/kit/div.ts'

export const u2netCard: DivNode = new DivContainer({
  "orientation": "vertical",
  "background": [{"type": "solid", "color": "#142834"}],
  "corner_radius": 12,
  "paddings": {
    "left": 12,
    "right": 12,
    "top": 10,
    "bottom": 10,
  },
  "border": {
    "corner_radius": 12,
    "stroke": {
      "color": "#06B6D4",
      "width": 1,
    },
  },
  "items": [
    new DivText({
      "text": "🪄 BACKGROUND REMOVAL — U-2-NETP (tools://u-2-Net.tflite · model not bundled)",
      "font_size": 11,
      "font_weight": "bold",
      "text_color": "#67E8F9",
    } as any),
    new DivText({
      "text": "Status: @{user.bg_remove_status}",
      "font_size": 12,
      "text_color": "#E0F2FE",
      "font_family": "monospace",
    } as any),
    new DivImage({
      "image_url": "@{user.u2net_mask_uri}",
      "preview_height": 200,
      "corner_radius": 10,
      "content_description": "Background-removed image",
    } as any),
    new DivContainer({
      "orientation": "horizontal",
      "item_spacing": 8,
      "items": [
        new DivContainer({
          "weight": 1,
          "items": [
            {
              "type": "button",
              "id": "tool_u-2-Net_tflite_segment",
              "text": "🪄 Remove Background (Camera)",
              "subtitle": "Returns UNSUPPORTED unless the U-2-Netp weights are bundled",
              "icon": "crop",
              "background_color": "#0891B2",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_u-2-Net.tflite_segment",
                "url": "tools://u-2-Net.tflite/segment",
                "payload": {
                  "operation": "segment",
                  "options": {
                    "threshold": "0.45",
                    "camera": "true",
                  },
                  "output": {
                    "status": "user.bg_remove_status",
                    "uri": "user.u2net_mask_uri",
                  },
                },
              },
            },
          ],
        } as any),
        new DivContainer({
          "weight": 1,
          "items": [
            {
              "type": "button",
              "id": "tool_u-2-Net_tflite_segment_file",
              "text": "🖼 Remove Background (Photo)",
              "subtitle": "Pick an existing image",
              "icon": "image",
              "background_color": "#155E75",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_u-2-Net.tflite_segment_file",
                "url": "tools://u-2-Net.tflite/segment",
                "payload": {
                  "operation": "segment",
                  "options": {
                    "threshold": "0.45",
                    "camera": "false",
                  },
                  "output": {
                    "status": "user.bg_remove_status",
                    "uri": "user.u2net_mask_uri",
                  },
                },
              },
            },
          ],
        } as any),
      ],
    } as any),
  ],
} as any)
