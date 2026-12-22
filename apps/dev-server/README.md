# Boda Playground — portable DivKit playground on Nitro

A server-driven-UI playground for the **Boda Boda Driver** DivKit card (plus two
more cards), built to run **anywhere**: Node, Cloudflare Pages, or as a fully
static dist you can point **Tauri** (or nginx, or any dumb file server) at.

```
┌────────────────────────────────────────────────────────────────────┐
│  Vite SPA (client/)  ──build──▶  public/  ◀── served by ──┐        │
│                                                           │        │
│  Nitro server (server/) ── /api/schemas/*  ───────────────┤        │
│    presets: node-server │ cloudflare_pages │ static       │        │
└────────────────────────────────────────────────────────────┘
```

## Why Nitro

One codebase, every runtime. The schema generators are pure JS modules — the
same module runs live on Node, on Cloudflare Workers (Pages Functions), and at
prerender time for static builds. The SPA is a hash-routed single page, so it
works from any static host and inside a Tauri shell with zero server
fallbacks.

## Commands

Runs as the `@apex/dev-server` package of the repository's pnpm workspace, so every
command is available from the repo root (`pnpm dev:dev-server`) or from this
directory (`pnpm dev`).

| Command                | What it does                                                     |
| ---------------------- | ---------------------------------------------------------------- |
| `pnpm dev`             | Nitro dev server on `:3000` (`PORT` overrides) serving the SPA + live API |
| `pnpm client:build`    | Rebuild the SPA into `public/` (needed after editing `client/`)  |
| `pnpm schemas:build`   | Refresh static schema snapshots into `client/public/schemas/`    |
| `pnpm build`           | SPA + API → `.output/` (node-server preset)                      |
| `pnpm build:static`    | SPA + prerendered API → `.output/public` — **Tauri-ready dist**  |
| `pnpm build:pages`     | SPA + `_worker.js` → `dist/` — **Cloudflare Pages**              |
| `pnpm start`           | Run the Node build: `PORT=3000 node .output/server/index.mjs`    |
| `pnpm typecheck`       | `tsc --noEmit` over `client/`, `server/` and `scripts/`          |

Unit tests for the render projection run on the workspace's vitest install:

```bash
pnpm test:dev-server        # from the repo root → vitest over client/src/** and tests/**
```

They cover the `json_list` row expansion, the Android `if()` → ternary rewrite and the
custom-block prop resolver, so a card that renders on the device keeps rendering here.

### Deploy targets

- **Node / Docker** — `pnpm build && node .output/server/index.mjs`
- **Cloudflare Pages** — `pnpm build:pages`, deploy `dist/`
  (`npx wrangler pages deploy dist`). `/api/schemas/*` become Pages Functions.
- **Tauri / static host** — `pnpm build:static`, point the app at
  `.output/public`. The API routes are prerendered to plain JSON files, so the
  dist is completely self-contained.

## Extending

### Add a card schema (server-side)

1. Create `server/utils/schemas/my-card.ts` — a pure JS module built with
   `@divkitframework/jsonbuilder` (no node builtins, so it prerenders on
   workers too).
2. Push `{ meta, build }` into `SCHEMAS` in `server/utils/schemas/registry.ts`.
3. Run `pnpm schemas:build` to refresh the static snapshots.

`/api/schemas/my-card`, the picker, and the static preset all pick it up
automatically.

### Add or edit a workspace (TypeScript-only)

Workspaces are authored under `workspaces/**` as TypeScript. The tree contains no `.json`
sources and no `.json` imports; `build-workspaces.mjs` fails if either appears.

- `workspaces/<slug>/index.ts` exports a `WorkspaceDefinition` (`meta`, `hub`, `cards`,
  `catalog`, `collections`, optional `targets.android`).
- `hub` is a full `DivCard`; every `cards[].card` is a **raw div body** (not a
  `{card:{...}}` document). Android embeds it under a Back button and supplies the hub's
  `user.*` declarations.
- Multi-page navigation uses `nav({ initial, cards })` (`sdui_nav`) with
  `nav://push|pop` targets; single-active switching uses `state(...)` (native `DivState`).
- `targets: { android: true }` marks the bundle for the Android demo assets. The bundle itself
  is written once to `client/public/workspaces/<slug>/`; the APK's
  `src/dev/resources/demo/<manifestId>/` tree is derived from it by the `syncDemoWorkspaces`
  Gradle task.
- Run `pnpm workspaces:build`; `pnpm workspaces:check` fails on drift.

### Serve a workspace to a dev APK (`/api/workspaces`)

The dev build is an authoring client: instead of rebuilding an APK for a card edit, install the
`divkit-sdui-pos-dev-arm64-v8a-<ref>` artifact once and pull the generated bundle from this
server. Everything the handset reads sits under one base — `<origin>/api/workspaces` — and is
built from `workspaces/**` on every request, so it is never stale:

| route | answer |
| --- | --- |
| `GET /api/workspaces` | `{ count, workspaces: [{ slug, manifestId, title, subtitle, cardCount, … }] }` |
| `GET /api/workspaces/index.json` | the same catalogue, which is what `DevWorkspaceTools` fetches |
| `GET /api/workspaces/<slug>/index.json` | the bundle `WorkspaceBundleCodec.decodeAny` reads (`manifest`, `hub`, `catalog`, `collections`, `cards`, `order`) |
| `GET /api/workspaces/<slug>/workspace.bin` | the `APXW` container prod builds expect; 404 unless `APEX_WORKSPACE_KEY` is set |
| `GET /api/workspaces/<slug>/share` | `{ url, binUrl, encrypted, qr: { svg, dataUrl } }` for the QR hand-off |

`<slug>` accepts the dev-server slug (`owner-pos`) or the manifest id (`owner_pos`).

The workspace view's **About** tab renders the QR (`uqr`). On the handset: launcher → dev tools
→ **Scan QR** (or paste the link) → the bundle is materialised under
`filesDir/workspaces/<id>` and the workspace reloads in place. Browse the dev-server through the
workstation's LAN address — the QR carries whatever host you opened the page on, and the phone
has to reach it. `APEX_WORKSPACE_KEY` (any passphrase, or 64 hex chars) additionally makes
`workspace.bin` available, which is the path `⋮ → Update workspace` prefers.

`apps/android/src/test/resources/workspaces/owner_pos.apxw` is a bundle sealed by
`server/utils/workspaceBin.ts` and decrypted by `WorkspacePackageTest`, so a change to either
side of the `APXW` format fails a test instead of a handset import.

### Add a custom div component (client-side)

DivKit's web runtime renders `{ type: 'custom', custom_type: '<key>' }` divs
through a registry passed to `render({ customComponents })`. This playground
keeps that registry in one file:

`client/src/divkit/customComponents.ts`

- implement the element (a web component host is defined for you via
  `defineCustomHost`), add a template function that receives
  `{ props, variables }`
- register it in `customComponentRegistry`
- reference it from any card: `{ type: 'custom', custom_type: '<key>',
  custom_props: { ... } }`

The **Custom Components Demo** card shows both patterns:

- `x-stat-ring` — template snapshot rendered from card variables
- `x-note-frame` — custom chrome wrapping live DivKit `items` through a
  `<slot>` (those children stay fully reactive)

Template snapshots are taken at render time; wrapped `items` are regular
DivKit children and update live with variables.

## Layout

```
client/                 SPA (React + Tailwind 4, hash-routed)
  src/simulator/        devices.css frames + scale-to-fit simulator
  src/divkit/           render wrapper + customComponents registry
  src/views/            Playground + Docs views
  public/schemas/       static schema snapshots (offline/Tauri fallback)
server/                 Nitro
  routes/api/schemas/   catalog + per-card JSON
  utils/schemas/        generators (boda, waiter, custom demo) + registry
workspaces/
  core/                 shared types, registry, generator, kit/ and divkit/ builders
  <slug>/index.ts       one WorkspaceDefinition per workspace
  <slug>/src/           cards, collections and variables for that workspace
scripts/                generators and drift checks
tests/                  tool contract fixtures + unit tests
legacy/                 old standalone generators/assets, not used by the build
public/                 built SPA (generated, gitignored — `pnpm client:build`)
```

## Notes

- DivKit runtime: `@divkitframework/divkit` 33.x (client-devtool build for the
  live variable inspector).
- Device frames: [devices.css](https://devicescss.xyz) (iPhone 14 Pro / 14 / X / 8,
  Pixel 6 Pro / Pixel, Galaxy S8, Z Fold4, iPad Pro) with auto scale-to-fit,
  rotation and a card-restart button.
- The `db:*` scripts and the legacy `src/` Next.js scaffold remain from the
  original environment but are unused by the playground.

## Cards are DivKit documents

Every workspace card is a DivKit document. The standard nodes (`container`, `text`, `image`,
`gallery`, `grid`, `state`, `tabs`, `input`, ...) come from the library, and the block names
this repo owns travel as `DivCustom`: `{type: "custom", custom_type: <name>, custom_props: {...}}`.
The list of owned blocks lives in `packages/contract/custom-blocks.json`; each host implements
them (Android `DivCustomBlockFactory`, iOS `DivCustomBlockFactory`, web/desktop registry).

`build-workspaces` normalises every card document through
`scripts/lib/divkit-normalize.mjs`, so a workspace written as plain JSON cannot ship a node
type that DivKit does not parse. Authors keep writing the short spelling; the bundle carries
the `DivCustom` shape.

The preview canvas still renders through `packages/pos-ui/src/android-runtime/` while the
Android renderer is being replaced by DivKit itself (see `docs/adr/0001-android-divkit-core-renderer.md`).

```
packages/pos-ui/src/android-runtime/   pure TS, no React, no DivKit
  vocabulary.ts    node types / native blocks / chart aliases / action types / URL schemes
                   (preview-only dispatch table; cards themselves carry `DivCustom`)
  expression.ts    the @{...} parser (functions, coercion, display formatting)
  values.ts        DivValue display/number/row semantics
  actions.ts       set_variable + array ops + URL dispatch, folded in order
  renderModel.ts   card JSON -> render tree (defaults, visibility, blocks, json_list)
  chart.ts         DivChartSpec: aggregation, price*qty, demo fallback
  theme.ts         light/dark colour adaptation
  icons.ts         icon catalog resolution (icons://native/<name>, aliases, Material ids)
  validate.ts      authoring check: unknown node types, action schemes, name/expr confusion
client/src/android/AndroidCard.tsx     the React renderer for that tree
client/src/workspace/toolRuntime.ts    dual-mode tool dispatch: local default, optional server
```

`packages/pos-ui` stays React-free on purpose: `apps/dev-server` uses React 19 while the
package declares React 18, and a second copy would break hooks. The renderer lives in the
app.

### Generated artifacts (do not hand-edit)

| Artifact | Generated from | Command |
| --- | --- | --- |
| `packages/contract/icons/native-icons.json` | `apps/android/.../NativeIconCatalog.kt` | `pnpm icons:build` |
| `apps/dev-server/client/public/workspaces/**` | `workspaces/**` | `pnpm workspaces:build` |

`client/public/workspaces/**` is generated output; edit the `workspaces/<slug>/` definitions
instead. The APK's `apps/android/src/dev/resources/demo/**` tree is derived from it at build
time (`syncDemoWorkspaces`) and is gitignored.

Each has a `--check` variant (`icons:check`, `workspaces:check`). Component types are DivKit's
own and are checked by `tsc` against `@divkitframework/jsonbuilder`, not by a hand-maintained
schema. `scripts/audit-workspaces.mjs` validates the parts that are ours: action schemes,
`tools://` operations, `local-db://` operations, navigation targets and required arguments.

### What the preview can and cannot do

- Navigation, variables (workspace-scoped like `EngineStateBridge`), `icons://`,
  `div-action://set_variable` and the whole `data.codec@1` family run for real in
  **local** mode; **server** mode runs the same family through `/api/tools/invoke`.
- `local-db://op/*` runs against an in-memory mirror of the workspace collections
  (`WorkspaceMemoryDb`, seeded from the bundle). It implements the registry's operations —
  `db.insert`/`update`/`upsert`/`query`/`query_one`/`count`/`delete`,
  `db.append_child`/`set_child_qty`/`remove_child`/`commit`, `doc.pack`/`append`/`unpack`,
  `lookup.resolve` — including schema validation, roll-ups (`sum`, `round2`), the merge-by-key
  child list with its stock ceiling, `editable_status` locks, canonical `lines_json`
  projections, reference delete guards and the `C1|…` transfer envelopes. Records live for the
  life of the page: a restart reloads the seed, exactly like a fresh workspace import.
- Native-only capabilities (camera, print, LAN sockets, ML, `db.import_schema`, …) are
  reported as **unavailable** locally. In **server** mode the families with a real server
  implementation run (files, clipboard, push, net HTTP + loopback hub, print ESC/POS, screen
  keep-awake, embedding, scan); the rest answer `UNSUPPORTED` with a reason. They never
  return a fabricated success — the point of the preview is to tell you when the device
  would do something it cannot show you.
- `sdui_numpad` / `sdui_signature` are web/desktop custom components that **Android renders
  as nothing**; the validator warns about them and they only appear in web-only workspaces.

### Tool execution: local (default) or server

Every `tools://` action goes through `dispatchWorkspaceUrl`. The toolbar's
`LOCAL | SERVER` switch selects where the tool runs:

- **local** (default) runs the in-page implementation: `data.codec@1` and
  `local-db://op/*` execute for real; anything else is reported `unavailable`.
- **server** posts `{ tool, operation, payload, context }` to
  `POST /api/tools/invoke` (same origin). The registry in `server/utils/tools/` owns a
  real implementation for codec, scan, files, offline-cache, clipboard, push, embedding,
  net (HTTP + loopback hub), print (ESC/POS encoder), screen (keep-awake) and an example
  `echo` tool. Hardware-only families (camera, haptics, beeper, biometrics, ML, realtime,
  code generation, image manipulation) answer `UNSUPPORTED` with a reason. `crypto` runs in
  Node via Web Crypto, so digest/HMAC/HKDF/PBKDF2/AES-GCM/Ed25519/X25519 are real server-side.
- A tool the server does not know (`status: 'unavailable'`, `reason: 'unknown-tool'`) falls
  back to the local implementation. A static build has no API route, so it always falls
  back. `GET /api/tools` lists the server inventory (`supported: false` marks the hardware
  families). Server mode needs the Node preset (or Cloudflare `nodejs_compat`); the static
  preset has no API route.

The card payload is flattened exactly like `EngineRouter` does on the device: flat scalars
in `payload.options` become top-level arguments, so a demo card's
`{ options: { text: '…' } }` reaches the tool as `{ text: '…' }`. `output` mappings are
applied on the server (`applyOutputMapping`) and again on the client, so the card's
`user.*` variables update the same way in both modes.

#### Add a server tool

1. Create `server/utils/tools/impl/<name>.ts` extending `ServerTool` (`id`, `aliases`,
   `operations`, `invoke(operation, payload, context)`), or put a workspace-specific tool
   in `server/utils/tools/custom.ts`.
2. Add the instance to `server/utils/tools/impl/index.ts` (or the registry).
3. Use `this.ok({ status, ...data })`, `this.failed(message, data)` or
   `this.refuse(status, message, data)`. `this.unavailable(reason)` makes the client fall
   back to its local implementation.
4. Nothing on the client changes: dispatch is id/alias based.

`EchoTool` in `server/utils/tools/custom.ts` is the smallest working extension.
