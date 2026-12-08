import { DivContainer, DivImage, DivText } from '@divkitframework/jsonbuilder'
import type { DivNode } from '../../../core/kit/div.ts'

export const scannerCard: DivNode = new DivContainer({
  "orientation": "vertical",
  "background": [{"type": "solid", "color": "#0C1F14"}],
  "corner_radius": 12,
  "item_spacing": 10,
  "paddings": {
    "left": 12,
    "right": 12,
    "top": 10,
    "bottom": 10,
  },
  "border": {
    "corner_radius": 12,
    "stroke": {
      "color": "#047857",
      "width": 2,
    },
  },
  "items": [
    new DivContainer({
      "background": [{"type": "solid", "color": "#0C1F14"}],
      "corner_radius": 10,
      "paddings": {
        "left": 12,
        "right": 12,
        "top": 10,
        "bottom": 10,
      },
      "border": {
        "corner_radius": 10,
        "stroke": {
          "color": "#047857",
          "width": 1,
        },
      },
      "items": [
        new DivText({
          "text": "📷 SCANNER — ML Kit + ZXing Live Camera (tools://scan)",
          "font_size": 13,
          "font_weight": "bold",
          "text_color": "#047857",
        } as any),
        new DivText({
          "text": "Point the camera at a barcode or QR code, or decode an image file. Results appear below.",
          "font_size": 11,
          "text_color": "#6EE7B7",
          "margins": {
            "top": 4,
          },
        } as any),
      ],
    } as any),
    new DivContainer({
      "background": [{"type": "solid", "color": "#0A1A0F"}],
      "corner_radius": 10,
      "paddings": {
        "left": 12,
        "right": 12,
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
      "item_spacing": 4,
      "items": [
        new DivText({
          "text": "CODE  @{user.scanned_code}",
          "font_size": 14,
          "font_weight": "bold",
          "text_color": "#34D399",
          "font_family": "monospace",
        } as any),
        new DivText({
          "text": "FORMAT  @{user.scanned_format}  •  TYPE  @{user.scanned_type}",
          "font_size": 12,
          "text_color": "#6EE7B7",
          "font_family": "monospace",
        } as any),
        new DivText({
          "text": "STATUS  @{user.scan_status}",
          "font_size": 11,
          "text_color": "#A7F3D0",
          "font_family": "monospace",
        } as any),
        new DivText({
          "text": "OCR  @{user.ocr_text}",
          "font_size": 11,
          "text_color": "#A7F3D0",
          "font_family": "monospace",
        } as any),
        new DivText({
          "text": "CONF  @{user.ocr_confidence}  •  BLOCKS  @{user.ocr_block_count}  •  MATCH  @{user.ocr_similarity}  •  FRAMES  @{user.ocr_frames}",
          "font_size": 11,
          "text_color": "#6EE7B7",
          "font_family": "monospace",
        } as any),
      ],
    } as any),
    new DivImage({
      "image_url": "@{user.scan_image_uri}",
      "preview_height": 180,
      "corner_radius": 10,
      "content_description": "Last scanned image",
    } as any),
    new DivText({
      "text": "LIVE — opens viewfinder and decodes what you point at",
      "font_size": 11,
      "font_weight": "bold",
      "text_color": "#A7F3D0",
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
              "id": "tool_scan_live_barcode",
              "text": "Barcode",
              "font_size": 12,
              "subtitle": "Camera",
              "icon": "scanner",
              "background_color": "#047857",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_scan_live_barcode",
                "url": "tools://scan/scan",
                "payload": {
                  "operation": "scan",
                  "options": {
                    "target_format": "barcode",
                    "camera": "true",
                  },
                  "output": {
                    "raw_value": "user.scanned_code",
                    "format": "user.scanned_format",
                    "type": "user.scanned_type",
                    "status": "user.scan_status",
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
              "id": "tool_scan_live_qr",
              "text": "QR code",
              "font_size": 12,
              "subtitle": "Camera",
              "icon": "qr_code",
              "background_color": "#0D9488",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_scan_live_qr",
                "url": "tools://scan/scan",
                "payload": {
                  "operation": "scan",
                  "options": {
                    "target_format": "qr",
                    "camera": "true",
                  },
                  "output": {
                    "raw_value": "user.scanned_code",
                    "format": "user.scanned_format",
                    "type": "user.scanned_type",
                    "status": "user.scan_status",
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
              "id": "tool_scan_live_both",
              "text": "Both",
              "font_size": 12,
              "subtitle": "Auto",
              "icon": "scanner",
              "background_color": "#065F46",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_scan_live_both",
                "url": "tools://scan/scan",
                "payload": {
                  "operation": "scan",
                  "options": {
                    "target_format": "any",
                    "camera": "true",
                  },
                  "output": {
                    "raw_value": "user.scanned_code",
                    "format": "user.scanned_format",
                    "type": "user.scanned_type",
                    "status": "user.scan_status",
                  },
                },
              },
            },
          ],
        } as any),
      ],
    } as any),
    new DivText({
      "text": "OCR — ML Kit text recognition",
      "font_size": 11,
      "font_weight": "bold",
      "text_color": "#A7F3D0",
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
              "id": "tool_scan_ocr_camera",
              "text": "Camera OCR",
              "subtitle": "Live ML Kit text scan",
              "icon": "search",
              "background_color": "#0369A1",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_scan_ocr_camera",
                "url": "tools://scan/ocr",
                "payload": {
                  "operation": "ocr",
                  "options": {
                    "camera": "true",
                    "continuous": "true",
                    "frames": "2",
                    "similarity": "0.9",
                  },
                  "output": {
                    "text": "user.ocr_text",
                    "confidence": "user.ocr_confidence",
                    "block_count": "user.ocr_block_count",
                    "similarity": "user.ocr_similarity",
                    "frames_matched": "user.ocr_frames",
                    "source_image": "user.scan_image_uri",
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
              "id": "tool_scan_ocr_photo",
              "text": "Photo OCR",
              "subtitle": "Pick from gallery",
              "icon": "search",
              "background_color": "#1D4ED8",
              "text_color": "#FFFFFF",
              "corner_radius": 10,
              "action": {
                "log_id": "exec_tool_scan_ocr_photo",
                "url": "tools://scan/ocr",
                "payload": {
                  "operation": "ocr",
                  "options": {
                    "camera": "false",
                  },
                  "output": {
                    "text": "user.ocr_text",
                    "confidence": "user.ocr_confidence",
                    "block_count": "user.ocr_block_count",
                    "source_image": "user.scan_image_uri",
                  },
                },
              },
            },
          ],
        } as any),
      ],
    } as any),
    new DivContainer({
      "background": [{"type": "solid", "color": "#071B10"}],
      "corner_radius": 10,
      "paddings": {
        "left": 12,
        "right": 12,
        "top": 10,
        "bottom": 10,
      },
      "item_spacing": 8,
      "border": {
        "corner_radius": 10,
        "stroke": {
          "color": "#064E3B",
          "width": 1,
        },
      },
      "items": [
        new DivText({
          "text": "DECODE FROM FILE (no camera needed)",
          "font_size": 11,
          "font_weight": "bold",
          "text_color": "#6EE7B7",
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
                  "id": "tool_scan_scan",
                  "text": "Sample barcode",
                  "font_size": 12,
                  "subtitle": "EAN-13 file",
                  "icon": "barcode",
                  "background_color": "#064E3B",
                  "text_color": "#FFFFFF",
                  "corner_radius": 10,
                  "action": {
                    "log_id": "exec_tool_scan_scan",
                    "url": "tools://scan/scan",
                    "payload": {
                      "operation": "scan",
                      "options": {
                        "target_format": "barcode",
                        "uri": "${demoBarcodeUri}",
                      },
                      "output": {
                        "raw_value": "user.scanned_code",
                        "format": "user.scanned_format",
                        "type": "user.scanned_type",
                        "status": "user.scan_status",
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
                  "id": "tool_scan_scan_qr",
                  "text": "Sample QR",
                  "font_size": 12,
                  "subtitle": "QR file",
                  "icon": "qr_code",
                  "background_color": "#065F46",
                  "text_color": "#FFFFFF",
                  "corner_radius": 10,
                  "action": {
                    "log_id": "exec_tool_scan_scan_qr",
                    "url": "tools://scan/scan",
                    "payload": {
                      "operation": "scan",
                      "options": {
                        "target_format": "qr",
                        "uri": "${demoQrUri}",
                      },
                      "output": {
                        "raw_value": "user.scanned_code",
                        "format": "user.scanned_format",
                        "type": "user.scanned_type",
                        "status": "user.scan_status",
                      },
                    },
                  },
                },
              ],
            } as any),
          ],
        } as any),
      ],
    } as any),
  ],
} as any)
