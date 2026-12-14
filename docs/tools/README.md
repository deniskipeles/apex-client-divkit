# Terminal Tools Documentation

Reference documentation for every capability shipped by the terminal tool engine.
Each document describes the architecture, parameters, output schema, and DivKit usage
for one tool.

Tools are invoked either through the unified `tools://<toolId>/<operation>` scheme or
through the versioned registry (`div-action://terminal.tool.invoke?tool=<capability>`).
See the main [`README.md`](../../README.md#native-tools--ai-vision-suite-tools) for the
dispatch contract and the provenance gate.

## Index

| Document | Primary `tools://` URI | Versioned capability | Summary |
| :--- | :--- | :--- | :--- |
| [scan.md](scan.md) | `tools://scan` | `vision.scan_code@1` | Unified 1D barcode & 2D QR optical decoder + OCR text mode. |
| [haptics.md](haptics.md) | `tools://haptics` | `hardware.haptics@1` | Semantic and waveform tactile feedback. |
| [beeper.md](beeper.md) | `tools://beeper` | `hardware.beeper@1` | PCM tone synthesis, profiles, and sequences. |
| [camera.md](camera.md) | `tools://camera` | `hardware.camera@1` (`vision.capture_photo@1` alias) | Camera frame capture and torch control. |
| [image-manipulation.md](image-manipulation.md) | `tools://image-manipulation` | `vision.image_manipulation@1` | On-device image ops & background removal. |
| [embed-image.md](embed-image.md) | — | `vision.embed_image@1` | Image descriptor vector (1000-dim). |
| [mobilenetv4-small.md](mobilenetv4-small.md) | `tools://MobileNetV4-small` | `vision.identify_product@1` | On-device INT8 image classification / SKU. |
| [u-2-net.md](u-2-net.md) | `tools://u-2-Net.tflite` | `vision.remove_background@1` | Salient object segmentation (alpha matte). |
| [embedding.md](embedding.md) | `tools://embedding` (alias `tools://vectorize`) | — | Text/image/OCR embeddings + cosine similarity. |
| [crypto.md](crypto.md) | `tools://crypto` | `crypto@1` | Stateless Web Crypto primitives (digest, HMAC, HKDF, PBKDF2, AES-GCM, signatures, X25519). |
| [biometrics.md](biometrics.md) | `tools://biometrics` | `auth.biometrics@1` | Biometric / PIN authorization gate. |
| [clipboard.md](clipboard.md) | `tools://clipboard` | `device.clipboard@1` | System clipboard copy/paste/clear. |
| [push.md](push.md) | `tools://push` | `network.push@1` | Background alerts & push notifications. |
| [offline-cache.md](offline-cache.md) | `tools://offline-cache` | `storage.offline_cache@1` | Offline page & schema cache. |
| [realtime-ws.md](realtime-ws.md) | `tools://realtime-ws` | `network.realtime@1` | SSE streams and ws:// / wss:// sockets over Ktor CIO: reader jobs, buffered `read`, DivKit pushes, and a prod cleartext gate limited to LAN/loopback hosts. |
| [net.md](net.md) | `tools://net` | `network.transfer@1` | Ktor HTTP client + embedded LAN transfer hub. |
| [print.md](print.md) | `tools://print` | `device.printer@1` | Bluetooth printer discovery & ESC/POS printing. |
| [code-generate.md](code-generate.md) | `tools://code-generate` | `vision.generate_code@1` | Barcode & QR / matrix code generation (ZXing). |
| [codec.md](codec.md) | `tools://codec` | `data.codec@1` | Base64/Base45 and JSON validate/extract/stringify/chunk/assemble. |
| [screen.md](screen.md) | `tools://screen/{keep-awake,screenshot,recording}` | `device.screen@1` | Wake-lock, screenshot and MP4 screen recording. |
| [files.md](files.md) | `tools://files` | `storage.files@1` | Tenant-scoped workspace file store (bytes in, bytes out). |
| [local-db.md](local-db.md) | `local-db://op/<name>` | `db.*` / `records.*` | Tenant SQLite bridge — insert/query/count/delete via DivKit actions. Engine reference: [local-db/](local-db/README.md) (ApexQuery v1/v2, compiler, schema, `@apex/query` builder). |
| [icons.md](icons.md) | `icons://native/<name>` | — | Bundled native POS icon catalog (285 icons) + Compose vector resolver. |
| [date.md](date.md) | `date://<op>` | — | Date arithmetic and the native picker DivKit 33 lacks (`now`, `parse`, `format`, `add`, `diff`, `compare`, `pick`), plus the `date_input` / `search_input` blocks. |

> `vision.remove_background@1` is reachable through two entry points: the higher-level
> [`image-manipulation.md`](image-manipulation.md) pipeline and the dedicated
> [`u-2-net.md`](u-2-net.md) segmentation model.
>
> `local-db://` and `icons://` are **URL schemes** (data plane), not `tools://` capabilities,
> but they share the same router and `user.*` output-mapping contract.
>
> Every capability in this index also ships a declarative case list that the on-device
> `ToolConformanceTest` executes and that the playground renders as buttons. See
> [`../tool-cases/README.md`](../tool-cases/README.md).

## Native surfaces

| Document | Surface | Summary |
| :--- | :--- | :--- |
| [notifications-tray.md](notifications-tray.md) | Top-bar bell + launcher badges | Grouped workspace notifications tray with per-notification View/Mark read/Mute actions and live unread counts. |

## Adding a new tool

When a new capability is added, wire it through every layer described in
[`AGENTS.md`](../../AGENTS.md#tool-capability-architecture-tools) and add a matching
document here plus a row in the index above.
