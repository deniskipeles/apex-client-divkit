import { DivContainer, DivImage, DivText } from '@divkitframework/jsonbuilder'
import type { DivNode } from '../../../core/kit/div.ts'

export const imageManipulationCard: DivNode = new DivContainer({
  "orientation": "vertical",
  "background": [{"type": "solid", "color": "#1E1B2E"}],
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
      "color": "#A78BFA",
      "width": 1,
    },
  },
  "items": [
    new DivText({
      "text": "🎛️ IMAGE MANIPULATION — REAL PIXELS IN, REAL PIXELS OUT (tools://image-manipulation)",
      "font_size": 11,
      "text_color": "#C4B5FD",
      "font_weight": "bold",
    } as any),
    new DivText({
      "text": "Every button below runs a real transform on the source shown underneath and writes a new PNG into the tenant media sandbox.",
      "font_size": 11,
      "text_color": "#5B21B6",
    } as any),
    new DivText({
      "text": "Source image",
      "font_size": 11,
      "text_color": "#DDD6FE",
      "font_weight": "bold",
    } as any),
    new DivImage({
      "image_url": "@{user.processed_source_uri}",
      "preview_height": 160,
      "corner_radius": 10,
      "content_description": "Source image being manipulated",
    } as any),
    new DivText({
      "text": "Output",
      "font_size": 11,
      "text_color": "#DDD6FE",
      "font_weight": "bold",
    } as any),
    new DivImage({
      "image_url": "@{user.processed_image_uri}",
      "preview_height": 200,
      "corner_radius": 10,
      "content_description": "Manipulated output image",
    } as any),
    new DivText({
      "text": "Status: @{user.image_processing_status} • @{user.processed_width}×@{user.processed_height}",
      "font_size": 11,
      "text_color": "#EDE9FE",
      "font_family": "monospace",
    } as any),
    new DivText({
      "text": "Background removal",
      "font_size": 11,
      "text_color": "#DDD6FE",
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
              "id": "tool_image-manipulation_remove_background",
              "text": "Remove Background",
              "subtitle": "tools://image-manipulation/remove_background",
              "icon": "crop",
              "background_color": "#7C3AED",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_image-manipulation_remove_background",
                "url": "tools://image-manipulation/remove_background",
                "payload": {
                  "operation": "remove_background",
                  "options": {
                    "op": "remove_background",
                    "threshold": "0.35",
                    "uri": "${demoImageUri}",
                  },
                  "output": {
                    "uri": "user.processed_image_uri",
                    "status": "user.image_processing_status",
                    "width": "user.processed_width",
                    "height": "user.processed_height",
                    "source_image": "user.processed_source_uri",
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
              "id": "tool_image-manipulation_remove_background_wide",
              "text": "Remove Wide Matte",
              "subtitle": "Wider colour tolerance",
              "icon": "wand",
              "background_color": "#6D28D9",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_image-manipulation_remove_background_wide",
                "url": "tools://image-manipulation/remove_background",
                "payload": {
                  "operation": "remove_background",
                  "options": {
                    "op": "remove_background",
                    "threshold": "0.6",
                    "uri": "${demoImageUri}",
                  },
                  "output": {
                    "uri": "user.processed_image_uri",
                    "status": "user.image_processing_status",
                    "width": "user.processed_width",
                    "height": "user.processed_height",
                    "source_image": "user.processed_source_uri",
                  },
                },
              },
            },
          ],
        } as any),
      ],
    } as any),
    new DivText({
      "text": "Smoothing",
      "font_size": 11,
      "text_color": "#DDD6FE",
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
              "id": "tool_image-manipulation_smooth",
              "text": "Edge-Preserving Smooth",
              "subtitle": "Bilateral, strength 0.6",
              "icon": "refresh",
              "background_color": "#4F46E5",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_image-manipulation_smooth",
                "url": "tools://image-manipulation/smooth",
                "payload": {
                  "operation": "smooth",
                  "options": {
                    "op": "smooth",
                    "type": "bilateral",
                    "strength": "0.6",
                    "uri": "${demoImageUri}",
                  },
                  "output": {
                    "uri": "user.processed_image_uri",
                    "status": "user.image_processing_status",
                    "width": "user.processed_width",
                    "height": "user.processed_height",
                    "source_image": "user.processed_source_uri",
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
              "id": "tool_image-manipulation_blur",
              "text": "Box Blur",
              "subtitle": "Uniform blur, radius 12",
              "icon": "blur",
              "background_color": "#4338CA",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_image-manipulation_blur",
                "url": "tools://image-manipulation/smooth",
                "payload": {
                  "operation": "smooth",
                  "options": {
                    "op": "smooth",
                    "type": "box",
                    "radius": "12",
                    "uri": "${demoImageUri}",
                  },
                  "output": {
                    "uri": "user.processed_image_uri",
                    "status": "user.image_processing_status",
                    "width": "user.processed_width",
                    "height": "user.processed_height",
                    "source_image": "user.processed_source_uri",
                  },
                },
              },
            },
          ],
        } as any),
      ],
    } as any),
    new DivText({
      "text": "Tone & colour",
      "font_size": 11,
      "text_color": "#DDD6FE",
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
              "id": "tool_image-manipulation_grayscale",
              "text": "Grayscale",
              "subtitle": "Saturation → 0",
              "icon": "palette",
              "background_color": "#0F766E",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_image-manipulation_grayscale",
                "url": "tools://image-manipulation/adjust_color",
                "payload": {
                  "operation": "adjust_color",
                  "options": {
                    "op": "adjust_color",
                    "grayscale": "true",
                    "uri": "${demoImageUri}",
                  },
                  "output": {
                    "uri": "user.processed_image_uri",
                    "status": "user.image_processing_status",
                    "width": "user.processed_width",
                    "height": "user.processed_height",
                    "source_image": "user.processed_source_uri",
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
              "id": "tool_image-manipulation_brighten",
              "text": "Brighten + Contrast",
              "subtitle": "brightness 0.18, contrast 1.25",
              "icon": "sun",
              "background_color": "#0D9488",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_image-manipulation_brighten",
                "url": "tools://image-manipulation/adjust_color",
                "payload": {
                  "operation": "adjust_color",
                  "options": {
                    "op": "adjust_color",
                    "brightness": "0.18",
                    "contrast": "1.25",
                    "uri": "${demoImageUri}",
                  },
                  "output": {
                    "uri": "user.processed_image_uri",
                    "status": "user.image_processing_status",
                    "width": "user.processed_width",
                    "height": "user.processed_height",
                    "source_image": "user.processed_source_uri",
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
              "id": "tool_image-manipulation_threshold",
              "text": "Binarize",
              "subtitle": "Threshold at 128",
              "icon": "barcode",
              "background_color": "#B45309",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_image-manipulation_threshold",
                "url": "tools://image-manipulation/threshold",
                "payload": {
                  "operation": "threshold",
                  "options": {
                    "op": "threshold",
                    "threshold": "128",
                    "uri": "${demoImageUri}",
                  },
                  "output": {
                    "uri": "user.processed_image_uri",
                    "status": "user.image_processing_status",
                    "width": "user.processed_width",
                    "height": "user.processed_height",
                    "source_image": "user.processed_source_uri",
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
              "id": "tool_image-manipulation_flip",
              "text": "Mirror",
              "subtitle": "Flip horizontally",
              "icon": "refresh",
              "background_color": "#92400E",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_image-manipulation_flip",
                "url": "tools://image-manipulation/process",
                "payload": {
                  "operation": "process",
                  "options": {
                    "op": "flip",
                    "direction": "horizontal",
                    "uri": "${demoImageUri}",
                  },
                  "output": {
                    "uri": "user.processed_image_uri",
                    "status": "user.image_processing_status",
                    "width": "user.processed_width",
                    "height": "user.processed_height",
                    "source_image": "user.processed_source_uri",
                  },
                },
              },
            },
          ],
        } as any),
      ],
    } as any),
    new DivText({
      "text": "Geometry",
      "font_size": 11,
      "text_color": "#DDD6FE",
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
              "id": "tool_image-manipulation_crop",
              "text": "Crop Centre",
              "subtitle": "Middle 60% of the frame",
              "icon": "crop",
              "background_color": "#BE123C",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_image-manipulation_crop",
                "url": "tools://image-manipulation/crop",
                "payload": {
                  "operation": "crop",
                  "options": {
                    "op": "crop",
                    "x": "20",
                    "y": "20",
                    "width": "60",
                    "height": "60",
                    "relative": "true",
                    "uri": "${demoImageUri}",
                  },
                  "output": {
                    "uri": "user.processed_image_uri",
                    "status": "user.image_processing_status",
                    "width": "user.processed_width",
                    "height": "user.processed_height",
                    "source_image": "user.processed_source_uri",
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
              "id": "tool_image-manipulation_resize",
              "text": "Resize to 320px",
              "subtitle": "Longest edge → 320",
              "icon": "image",
              "background_color": "#9F1239",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_image-manipulation_resize",
                "url": "tools://image-manipulation/resize",
                "payload": {
                  "operation": "resize",
                  "options": {
                    "op": "resize",
                    "max_dimension": "320",
                    "uri": "${demoImageUri}",
                  },
                  "output": {
                    "uri": "user.processed_image_uri",
                    "status": "user.image_processing_status",
                    "width": "user.processed_width",
                    "height": "user.processed_height",
                    "source_image": "user.processed_source_uri",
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
              "id": "tool_image-manipulation_rotate",
              "text": "Rotate 90°",
              "subtitle": "Clockwise quarter turn",
              "icon": "refresh",
              "background_color": "#7E22CE",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_image-manipulation_rotate",
                "url": "tools://image-manipulation/process",
                "payload": {
                  "operation": "process",
                  "options": {
                    "op": "rotate",
                    "degrees": "90",
                    "uri": "${demoImageUri}",
                  },
                  "output": {
                    "uri": "user.processed_image_uri",
                    "status": "user.image_processing_status",
                    "width": "user.processed_width",
                    "height": "user.processed_height",
                    "source_image": "user.processed_source_uri",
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
              "id": "tool_image-manipulation_pick",
              "text": "Use My Photo",
              "subtitle": "Capture or pick a source, then transform it",
              "icon": "camera",
              "background_color": "#5B21B6",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_image-manipulation_pick",
                "url": "tools://image-manipulation/smooth",
                "payload": {
                  "operation": "smooth",
                  "options": {
                    "op": "smooth",
                    "type": "bilateral",
                    "strength": "0.4",
                    "camera": "true",
                  },
                  "output": {
                    "uri": "user.processed_image_uri",
                    "status": "user.image_processing_status",
                    "width": "user.processed_width",
                    "height": "user.processed_height",
                    "source_image": "user.processed_source_uri",
                  },
                },
              },
            },
          ],
        } as any),
      ],
    } as any),
    new DivText({
      "text": "Pipeline",
      "font_size": 11,
      "text_color": "#DDD6FE",
      "font_weight": "bold",
    } as any),
    new DivContainer({
      "weight": 1,
      "items": [
        {
          "type": "button",
          "id": "tool_image-manipulation_pipeline",
          "text": "Run Pipeline: crop → smooth → brighten",
          "subtitle": "One call, three steps",
          "icon": "wand",
          "background_color": "#6B21A8",
          "text_color": "#FFFFFF",
          "corner_radius": 10,
          "action": {
            "log_id": "exec_tool_image-manipulation_pipeline",
            "url": "tools://image-manipulation/process",
            "payload": {
              "operation": "process",
              "options": {
                "op": "process",
                "uri": "${demoImageUri}",
                "pipeline": "[{\"op\": \"crop\", \"x\": 10, \"y\": 10, \"width\": 80, \"height\": 80, \"relative\": true}, {\"op\": \"smooth\", \"type\": \"bilateral\", \"strength\": 0.4}, {\"op\": \"adjust_color\", \"brightness\": 0.1, \"contrast\": 1.1}]",
              },
              "output": {
                "uri": "user.processed_image_uri",
                "status": "user.image_processing_status",
                "width": "user.processed_width",
                "height": "user.processed_height",
                "source_image": "user.processed_source_uri",
              },
            },
          },
        },
      ],
    } as any),
  ],
} as any)
