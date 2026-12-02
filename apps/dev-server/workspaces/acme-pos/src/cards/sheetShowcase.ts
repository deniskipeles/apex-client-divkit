import { DivContainer, DivText } from '@divkitframework/jsonbuilder'
import type { DivNode } from '../../../core/kit/div.ts'

export const sheetShowcaseCard: DivNode = {
  "card": {
    "log_id": "sheet_showcase",
    "variables": [
      {
        "name": "user.sheet_showcase_note",
        "type": "string",
        "value": "",
      },
    ],
    "states": [
      {
        "state_id": 0,
        "div": new DivContainer({
          "orientation": "vertical",
          "item_spacing": 12,
          "items": [
            new DivText({
              "text": "Sheet showcase",
              "font_size": 22,
              "font_weight": "bold",
              "text_color": "#F8FAFC",
            } as any),
            new DivText({
              "text": "This card is presented as a modal bottom sheet through the sheet:// navigation scheme. It is the same DivKit document the workspace host renders, so sheets can carry any card.",
              "font_size": 13,
              "text_color": "#94A3B8",
            } as any),
            new DivText({
              "text": "Present it again with sheet://present?card_id=sheet_showcase, or close it with sheet://dismiss.",
              "font_size": 12,
              "text_color": "#94A3B8",
              "font_family": "monospace",
            } as any),
            new DivText({
              "text": "Close sheet",
              "font_size": 15,
              "font_weight": "bold",
              "text_color": "#FFFFFF",
              "background": [{"type": "solid", "color": "#8B5CF6"}],
              "corner_radius": 12,
              "paddings": {
                "left": 16,
                "right": 16,
                "top": 14,
                "bottom": 14,
              },
              "actions": [
                {
                  "type": "div-action",
                  "url": "sheet://dismiss",
                  "log_id": "sheet_showcase_close",
                },
              ],
              "id": "sheet_showcase_close",
            } as any),
          ],
        } as any),
      },
    ],
  },
}
