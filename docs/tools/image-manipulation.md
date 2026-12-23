# Architectural Model

```
┌────────────────────────────────────────────────────────────────────────┐
│                        SDUI DOCUMENT / APP                             │
│       (Product Photos, ID Badges, Document Scanning, Avatars)          │
│                                                                        │
│  Calls: tools://image-manipulation/process                             │
│  Payload: {                                                            │
│    "uri": "@{camera_capture_uri}",                                     │
│    "pipeline": [                                                       │
│      { "op": "crop", "x": 0, "y": 0, "width": 800, "height": 800 },    │
│      { "op": "smooth", "type": "bilateral", "radius": 8 }              │
│    ]                                                                   │
│  }                                                                     │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                  NATIVE IMAGE MANIPULATION RUNTIME                     │
│                                                                        │
│  1. Smoothing & Filtering Engine (0MB, High-Performance Canvas):       │
│     • Bilateral edge-preserving smoothing                              │
│     • Gaussian convolution & Fast StackBlur                            │
│  2. Color Transform Matrix:                                            │
│     • ColorMatrix contrast, brightness, saturation, grayscale          │
│  3. Geometry & Resampling:                                             │
│     • High-fidelity bilinear scaling, aspect-ratio cropping, rotation  │
│  4. Thresholding:                                                      │
│     • Luminance binarization for document scanning                     │
│  5. Storage Sandbox:                                                   │
│     • Origin-isolated output: `workspaces/<tenantId>/media/proc_*.png` │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼ Output Descriptor
┌────────────────────────────────────────────────────────────────────────┐
│  {                                                                     │
│    "uri": "file://.../workspaces/<tenantId>/media/proc_4a8f9c.png",    │
│    "width": 1280,                                                      │
│    "height": 720,                                                      │
│    "mime_type": "image/png",                                           │
│    "operations_applied": ["crop", "smooth"],                           │
│    "status": "SUCCESS"                                                 │
│  }                                                                     │
└────────────────────────────────────────────────────────────────────────┘
```

# Universal Image Manipulation Tool (`tools://image-manipulation` / `vision.image_manipulation@1`)

The **Universal Image Manipulation Tool** provides unopinionated, on-device image processing with no bundled model files.

It supports edge-preserving smoothing, color/tone adjustment, thresholding, and geometric cropping/resizing, rotation and flipping.

Background removal is **not** part of this tool. The `remove_background` operation, the
color-matte fallback and the `u-2-Net.tflite` segmentation entry point were removed from the
contract and every runtime, and no upscaler ships either; a workspace that needs a cutout or a
super-resolution step must supply its own pipeline.

---

## 1. Parameters & Options

Invoked via:
- `tools://image-manipulation/process`
- `tools://image-manipulation/smooth`
- `tools://image-manipulation/adjust_color`
- `div-action://terminal.tool.invoke?tool=vision.image_manipulation@1`

### Parameters (`payload`)

| Parameter | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `uri` / `image` | `string` | *required* | Source image file URI (`file://...`), `content://...`, or Base64 Data URL. |
| `pipeline` | `array` | `null` | Array of step objects executed in sequence (e.g. `[{"op":"crop","width":400},{"op":"smooth"}]`). |
| `encoding` | `string` | `"uri"` | Return format: `"uri"`, `"base64"`, or `"both"`. |

### Operation Step Options

| Operation (`op`) | Arguments | Description |
| :--- | :--- | :--- |
| `smooth` | `radius` (`1` to `40`), `type` (`"bilateral"`, `"box"`, `"gaussian"`) | Smoothes skin and texture while preserving high-contrast edges. |
| `adjust_color` | `brightness` (`-1.0` to `1.0`), `contrast` (`0.0` to `2.0`), `saturation` (`0.0` to `2.0`), `grayscale` (`bool`) | Color and tone adjustment matrix. |
| `threshold` | `threshold` (`0` to `255`) | High-contrast black/white binarization for document scanning. |
| `crop` | `x`, `y`, `width`, `height` | Bounding box crop. |
| `resize` | `width`, `height` | High-fidelity bilinear scaling. |

---

## 2. Tool Output Schema

| Field | Type | Description |
| :--- | :--- | :--- |
| `uri` | `string` | Sandboxed output file URI (`file://.../workspaces/<tenantId>/media/proc_<id>.png`). |
| `image_id` | `string` | Unique media identifier. |
| `width` | `integer` | Pixel width of the processed image. |
| `height` | `integer` | Pixel height of the processed image. |
| `size_bytes` | `integer` | Output PNG size in bytes. |
| `mime_type` | `string` | Image MIME type (`"image/png"`). |
| `operations` | `string` | Comma-separated list of operations applied. |
| `base64` | `string?` | Base64-encoded image (only if requested via `encoding`). |
| `status` | `string` | `"SUCCESS"` or `"FAILED"`. |

---

## 3. DivKit SDUI Usage Examples

### Example A: Resize a Captured Photo for a Tile
```json
{
  "type": "button",
  "text": "Resize Photo",
  "action": {
    "url": "tools://image-manipulation/resize",
    "payload": {
      "uri": "@{captured_photo_uri}",
      "max_dimension": 800,
      "output": {
        "uri": "tile_image_uri",
        "status": "tile_status"
      }
    }
  }
}
```

### Example B: Crop + Bilateral Smoothing Pipeline
```json
{
  "type": "button",
  "text": "Enhance & Clean Avatar",
  "action": {
    "url": "tools://image-manipulation/process",
    "payload": {
      "uri": "@{user_avatar_uri}",
      "pipeline": [
        {
          "op": "crop",
          "x": 10,
          "y": 10,
          "width": 90,
          "height": 90,
          "relative": true
        },
        {
          "op": "smooth",
          "type": "bilateral",
          "radius": 8
        }
      ],
      "output": {
        "uri": "enhanced_avatar_uri"
      }
    }
  }
}
```

### Example C: Document Binarization (Receipt / Form OCR Prep)
```json
{
  "type": "button",
  "text": "Binarize Document for OCR",
  "action": {
    "url": "tools://image-manipulation/threshold",
    "payload": {
      "uri": "@{scanned_document_uri}",
      "threshold": 130,
      "output": {
        "uri": "binarized_document_uri"
      }
    }
  }
}
```