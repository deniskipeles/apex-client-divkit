import { DivContainer, DivImage, DivText } from '@divkitframework/jsonbuilder'
import type { DivNode } from '../../../core/kit/div.ts'

export const cameraCard: DivNode = new DivContainer({
  "orientation": "vertical",
  "background": [{"type": "solid", "color": "#0C2B3A"}],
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
      "color": "#22D3EE",
      "width": 1,
    },
  },
  "items": [
    new DivText({
      "text": "📸 CAMERA — LIVE PREVIEW & CAPTURE (tools://camera)",
      "font_size": 11,
      "text_color": "#67E8F9",
      "font_weight": "bold",
    } as any),
    new DivText({
      "text": "Last capture: @{(user.camera_capture_uri == '') ? ('none yet — tap Capture') : (user.camera_capture_uri)}",
      "font_size": 12,
      "text_color": "#CFFAFE",
      "font_family": "monospace",
    } as any),
    new DivImage({
      "image_url": "@{user.camera_capture_uri}",
      "preview_height": 200,
      "corner_radius": 10,
      "content_description": "Last capture",
    } as any),
    new DivText({
      "text": "Torch: @{user.camera_torch_state}",
      "font_size": 12,
      "text_color": "#CFFAFE",
      "font_family": "monospace",
    } as any),
    new DivText({
      "text": "Capture opens the viewfinder; press the shutter to take the photo",
      "font_size": 11,
      "text_color": "#A5F3FC",
      "font_weight": "bold",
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
              "id": "tool_camera_capture",
              "text": "Capture Photo (Back)",
              "subtitle": "Rear camera, opens preview",
              "icon": "camera",
              "background_color": "#0891B2",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_camera_capture",
                "url": "tools://camera/capture",
                "payload": {
                  "operation": "capture",
                  "options": {
                    "facing": "back",
                    "max_dimension": "1920",
                    "encoding": "uri",
                  },
                  "output": {
                    "uri": "user.camera_capture_uri",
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
              "id": "tool_camera_capture_front",
              "text": "Capture Photo (Front)",
              "subtitle": "Front camera, opens preview",
              "icon": "camera",
              "background_color": "#0E7490",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_camera_capture_front",
                "url": "tools://camera/capture",
                "payload": {
                  "operation": "capture",
                  "options": {
                    "facing": "front",
                    "max_dimension": "1920",
                    "encoding": "uri",
                  },
                  "output": {
                    "uri": "user.camera_capture_uri",
                  },
                },
              },
            },
          ],
        } as any),
      ],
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
              "id": "tool_camera_torch_on",
              "text": "Torch On",
              "subtitle": "Rear flash LED",
              "icon": "camera",
              "background_color": "#B45309",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_camera_torch_on",
                "url": "tools://camera/torch_toggle",
                "payload": {
                  "operation": "torch_toggle",
                  "options": {
                    "state": "on",
                  },
                  "output": {
                    "torch_state": "user.camera_torch_state",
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
              "id": "tool_camera_torch_off",
              "text": "Torch Off",
              "subtitle": "Rear flash LED",
              "icon": "camera",
              "background_color": "#78350F",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_camera_torch_off",
                "url": "tools://camera/torch_toggle",
                "payload": {
                  "operation": "torch_toggle",
                  "options": {
                    "state": "off",
                  },
                  "output": {
                    "torch_state": "user.camera_torch_state",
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
