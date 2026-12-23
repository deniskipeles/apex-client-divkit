# Deploying the workspace gateway

`apps/gateway` publishes workspace bundles to the terminal. It is not a server: it is one
script executed by **ApexKit**'s runtime, plus a static dashboard. There is nothing to
containerise, no platform preset and no Node process on the request path.

Two generations ship the same contract: [`v1`](../../apps/gateway/v1) (a pre-bundled
`gateway.mjs` for the older sandbox) and [`v2`](../../apps/gateway/v2) (one `gateway.ts` that
ApexKit transpiles, built on Hono and `node:crypto`). Use v2 on ApexKit `v0.1.0-beta.3` or newer;
the steps below are identical apart from which deploy script you run.

```
browser ──▶ static dashboard (any host)          handset
                  │                                 │
                  └──────────┬──────────────────────┘
                             ▼
              ApexKit  https://apexkit.example.com
              ├── collections: apps, json_schemas, workspace_requests, complaints
              ├── storage:     uploaded bundle documents
              ├── users:       dashboard accounts (passwords never leave ApexKit)
              └── script:      gateway  ← edge/dist/gateway.mjs
                     GET /api/v1/run/gateway/api/workspaces/...
```

ApexKit is the stateful service. It owns the catalogue, the uploaded documents and the accounts;
the script only adds the publishing rules, licensing and the sealed `.bin`.

## 1. Provision ApexKit

Any host that can run the ApexKit binary works — a VM, a container, a PaaS. Two things matter:

- **TLS in front of it.** Dashboard tokens travel as `Authorization: Bearer`, and `workspace.bin`
  is only confidential because it is sealed.
- **A persistent data directory.** It holds the catalogue and every uploaded bundle. Back it up;
  keep it across upgrades.

```bash
apps/gateway/v1/scripts/fetch-apexkit.sh  # or: pnpm apexkit:fetch
artifacts/apexkit/apexkit --help
```

Run it with the environment the gateway needs (see step 3). The first start creates the admin
account (`admin@apexkit.io` / `password` unless `APEXKIT_ADMIN_PASSWORD` is set) — change it.

## 2. Build and upload the function

v2 — no build step, the source is what ships:

```bash
APEXKIT_URL=https://apexkit.example.com \
APEXKIT_EMAIL=admin@example.com APEXKIT_PASSWORD=… \
  node apps/gateway/v2/deploy.mjs
```

v1 — bundle first, then upload:

```bash
pnpm -C apps/gateway run v1:build     # vite build + edge bundle + smoke test
APEXKIT_URL=https://apexkit.example.com \
APEXKIT_EMAIL=admin@example.com APEXKIT_PASSWORD=… \
  node apps/gateway/v1/scripts/deploy.mjs
```

`deploy.mjs` creates the four collections (idempotent), then creates or updates the script named
`gateway` (`GATEWAY_SCRIPT_NAME` overrides). It prints both bases:

```
deployed script gateway (id 24) to https://apexkit.example.com
  dashboard API : https://apexkit.example.com/api/v1/run/gateway
  handset URL   : https://apexkit.example.com/api/v1/run/gateway/api/workspaces
```

`pnpm -C apps/gateway run v1:build` also runs `v1/scripts/smoke-edge.mjs`, which imports the
built bundle with stubbed sandbox globals and drives publish → verify → serve → decrypt, so a
broken bundle fails the build instead of the deployment.

v2 has no bundle to smoke: `node apps/gateway/v2/e2e.mjs` starts its own ApexKit on a scratch
data directory, deploys `gateway.ts` and drives the same flow over real HTTP — including
decrypting the served `workspace.bin`. Run it after any change to the function; it is also the
`gateway-v2` CI job.

## 3. Configure the deployment

Set these on ApexKit itself. The script can only read configuration through `$env.get`, so a
`.env` file next to the binary or the platform's environment panel is what counts — not the
dashboard's build environment.

| variable | required | meaning |
| --- | --- | --- |
| `GATEWAY_ADMIN_TOKEN` | yes for CI | machine token for `/api/apps/**`; empty disables the admin API (503) |
| `APEX_WORKSPACE_KEY` | yes for prod bundles | default `APXW` key: 64 hex, base64 (32 bytes) or a passphrase (SHA-256) |
| `GATEWAY_ADMIN_EMAILS` | no | comma-separated emails that always get the admin console |
| `GATEWAY_PUBLIC_URL` | no | public base for share links and QR codes; defaults to `<origin>/api/v1/run/gateway` |
| `BASE_URL` | no | ApexKit's base URL when the script must reach it by an internal name. ApexKit's own injected value (`x-forwarded-proto` + bind address) is corrected: a loopback host is plain `http`, and a routable `x-forwarded-host` wins |

Without `APEX_WORKSPACE_KEY` (and no per-app `workspaceKey`) `index.json` still works and
`workspace.bin` answers `404` with `this gateway has no workspace key`, which keeps a dev-only
deployment honest instead of shipping an unsealed bundle.

The key must match the APK's `APEX_WORKSPACE_KEY`, because the handset derives the AES key from
it (`WorkspaceRepository.key()`); a mismatch fails closed on the device.

### A tunnel in front of ApexKit must not rewrite `Host`

Every install link and QR code is built from the request's host: `x-forwarded-host`, else `Host`,
else the bind address. A tunnel that forwards the host works untouched —

```bash
cloudflared tunnel --url http://127.0.0.1:8090 --http-host-header \
  cleanup-pick-flooring-marcus.trycloudflare.com
```

— but the default cloudflared behaviour sets `Host` to the origin, so the gateway derives
`http://127.0.0.1:8090/api/v1/run/gateway`, and a handset that follows the `index.json` or
`share` document lands on its own loopback and fails. Set the public base explicitly in that case:

```
GATEWAY_PUBLIC_URL=https://<tunnel-host>/api/v1/run/gateway
```

`GET /api/health` reports the derivation (`publicUrl`, `publicUrlLoopback`) and spells the fix out
in `publicUrlWarning` when it landed on a loopback host, which is faster than reading it off a
phone. Self-calls to ApexKit are unaffected — they never use the public host.

## 4. Host the dashboard

There is one dashboard, not one per generation: `apps/gateway/client/` is the only source, and
`pnpm -C apps/gateway run build:client` writes it to `apps/gateway/dist/client/`. `v1:build` and
`v2:build` both call that script, so whichever function you deployed is served by the same
bundle. Serve `dist/client/` from any static host — the same ApexKit origin, a CDN, or the same
reverse proxy.

The API base is baked in at build time:

```bash
VITE_APEX_EDGE_URL=https://apexkit.example.com/api/v1/run/gateway \
  pnpm -C apps/gateway run v1:build
```

The default is the relative `/api/v1/run/gateway`, which works when the dashboard is served
behind a proxy that forwards that prefix to ApexKit. The function answers CORS with
`access-control-allow-origin: *` and handles `OPTIONS`, so a separate origin also works — but a
separate origin means the browser sends the bearer token cross-site, so keep both on one TLS
site when you can.

Reverse-proxy example (nginx):

```nginx
location /api/ {
    proxy_pass https://apexkit.internal;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host $host;
}

location / {
    root /srv/apex-dashboard;
    try_files $uri /index.html;
}
```

The forwarded headers matter: the function builds absolute URLs (catalogue entries, share links,
webhook payloads) from the request origin.

## 5. Point the terminal at it

The handset wants the workspace base, not the function base:

| build | `GATEWAY_URL` |
| --- | --- |
| emulator, local ApexKit | `http://10.0.2.2:8090/api/v1/run/gateway/api/workspaces` |
| device on the LAN | `http://<workstation-ip>:8090/api/v1/run/gateway/api/workspaces` |
| production | `https://apexkit.example.com/api/v1/run/gateway/api/workspaces` |

`WorkspaceUpdate.endpoint` reads `manifest.urls.updates.baseUrl`, then `BuildConfig.GATEWAY_URL`,
then `urls.tunnel + /workspaces`; it tries `<base>/<slug>/workspace.bin` and falls back to
`<base>/<slug>/index.json`. A dev build may talk plain HTTP (`src/dev/AndroidManifest.xml` sets
`usesCleartextTraffic`); a prod build may not, so production must be https.

## 6. Publish

Upload the **workspace folder**, not a hand-written document. The gateway unzips it, scans the
tree (`workspace.json`, `card.json`, `tools/<card>.json`, `collections/*.json`), packs every part
into one `apex.workspace.bundle/1` document and refuses a tree that is missing a card, a
collection, the hub or a readable manifest — a `422` carrying `data.issues` instead of a version
that renders an empty screen. The dashboard's upload dialog takes the same `.zip`.

```bash
GATEWAY=https://apexkit.example.com/api/v1/run/gateway
TOKEN=$(openssl rand -hex 24)          # must equal GATEWAY_ADMIN_TOKEN on the deployment

curl -fsS -X POST "$GATEWAY/api/apps/owner-pos" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"uid":"owner-pos","name":"Owner POS"}'

# the folder itself; --bundle also takes a .zip, a packed .json or a URL
pnpm gateway:publish --app owner-pos \
  --bundle apps/dev-server/client/public/workspaces/owner-pos --verify
```

The same over `curl`, from the folder's parent. The archive travels **base64**, because ApexKit
decodes a request body as UTF-8 and re-encodes it — a raw zip arrives with every non-UTF-8 byte
replaced (a 276-byte archive arrived as 320), so `application/zip` is refused with that
instruction:

```bash
(cd apps/dev-server/client/public/workspaces && zip -qr /tmp/owner-pos.zip owner-pos)
python3 -c 'import base64,json,sys; print(json.dumps({"bundleBase64": base64.b64encode(open("/tmp/owner-pos.zip","rb").read()).decode()}))' \
  > /tmp/owner-pos.json
curl -fsS -X POST "$GATEWAY/api/apps/owner-pos/schemas?version=1.7.0" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  --data-binary @/tmp/owner-pos.json
curl -fsS -X POST "$GATEWAY/api/apps/owner-pos/schemas/<schemaId>/verify" \
  -H "Authorization: Bearer $TOKEN"
```

The envelope also takes `version`, `name` and `notes`, and a bare base64 body works too. A packed
`.json` document is still accepted for compatibility (`content-type: application/json` with the
document itself); it is stored byte-for-byte and the upload answer warns that its tree was not
verified.

### What the gateway injects before serving

Both surfaces are built from the stored document at read time, and the **licence controls come
from the app row, never from the upload**:

- `manifest.id` is set to the app's manifest id, so a bundle cannot claim another workspace.
- `manifest.access` is replaced with `{issuedAt, workspaceUid, expiresAt, plan, allowPeerShare}`;
  `expiresAt`/`plan` mirror `expires_at`/`plan` on the `apps` record (the same values `appStatus`
  enforces on the read path), and `allowPeerShare` is preserved from the author.
- `manifest.urls.updates` becomes `{baseUrl: <origin>/api/workspaces, slug}`, so an applied update
  keeps pointing at the gateway it came from.

Neither surface is byte-equal to the upload, because the controls are stamped on both:

| surface | shape | carries the controls |
| --- | --- | --- |
| `<slug>/index.json` | the packed `apex.workspace.bundle/1` document, plaintext, JSON | yes |
| `<slug>/workspace.bin` | `APXW \| 1 \| nonce \| AES-256-GCM(gzip(same document))` | yes |

The plaintext path is stamped for the same reason as the sealed one: a dev handset installs
`index.json` directly, so a licence claim inside the archive would otherwise be the one the device
enforces. Change the app's expiry and the next read of either surface carries the new value with
no re-upload, while the ETags (namespaced per representation) still answer `304`.

`injectWorkspaceControls` is a pure function in [`shared/workspace-bundle.ts`](../../apps/gateway/shared/workspace-bundle.ts),
so the dashboard can show exactly what will be served without calling the gateway.

### Structure verification before publishing

A version is a zip of the **whole workspace folder**, because that is what the handset needs:
`workspace.json`, `card.json`, `tool_catalog.json`, `tools/<card>.json` and `collections/*.json`.
Uploading the parts one at a time is what breaks a tree — nothing ties two separate uploads into
one bundle.

The scan (`packWorkspaceUpload`) is not advisory. It strips a wrapping top-level directory, drops
build noise, refuses paths outside the root, and fails the upload with `data.issues` when the tree
has no readable `workspace.json`, more than one of them, no hub card, an unreadable card or
collection, or a manifest the handset would reject (`manifestIssues`). The dashboard's upload
dialog runs the same function in the browser, so its preview and the `422` cannot disagree.

`GET /api/apps/<uid>/schemas/<id>/structure` re-scans a **stored** version and answers what will
be served for it:

```json
{
  "structure": { "source": "zip", "root": "owner-pos", "hub": "card.json",
                 "cards": ["owner_pos", "owner_inventory", "owner_sales"],
                 "collections": ["inventory", "orders", "order_lines"],
                 "files": ["workspace.json", "card.json", "…"], "errors": [], "warnings": [] },
  "access": { "workspaceUid": "owner-pos", "issuedAt": "…", "expiresAt": "…", "plan": "…" },
  "served": { "index": "…/api/workspaces/owner-pos/index.json",
              "bin": "…/api/workspaces/owner-pos/workspace.bin" },
  "published": true,
  "status": "active"
}
```

The App Studio's version row opens it with **structure**, so an operator confirms the tree and the
licence the gateway will attach before a handset installs anything.

`publish.mjs` reads `GATEWAY_URL` as the **edge base** (`…/api/v1/run/gateway`), not the
workspace base.

## 7. Verify the deployment

```bash
pnpm -C apps/gateway run v2:e2e  # its own ApexKit: create → upload (zip) → verify → scan → decrypt (96 checks)
pnpm -C apps/gateway run v1:e2e  # the same flow against a deployed v1
```

The checks that catch a misconfigured deployment, in order:

1. `GET /api/health` — `status: ok`, `runtime: apexkit-edge`, `collections` listing all four and
   `binKeyConfigured: true` for a prod deployment.
2. `GET /api/workspaces/index.json` — verified apps only, each with absolute `index`, `bin` and
   `share` URLs on the host the browser used.
3. `GET /api/workspaces/<slug>/workspace.bin` — `APXW` magic, decrypting with the same key the
   APK was built with.
4. `POST /api/apps` without a token — `401` (a `503` means `GATEWAY_ADMIN_TOKEN` is unset, which
   is the fail-closed default).

### Prove an install link before a handset sees it

A phone only says "rejected"; the probe says which of the three things is wrong — the URL never
reached the gateway, the gateway sealed with a different key, or the licence pins another app.

```bash
# what the handset fetches: container only
node apps/gateway/scripts/probe-workspace-bin.mjs \
  https://<origin>/api/v1/run/gateway/api/workspaces/<slug>/workspace.bin

# prove the APK opens it: same key as -PapexWorkspaceKey / APEX_WORKSPACE_KEY
node apps/gateway/scripts/probe-workspace-bin.mjs <url|--file path> \
  --key <64 hex | base64 | passphrase> [--app-key <APP_KEY> --device-id <android id>]
```

| probe says | meaning |
| --- | --- |
| `http 401/403 …` | a session or auth gate answered: the request never reached the gateway, so the key was never involved. Studio/proxy URLs (`*.studios.litng.ai`) expire with the session — host the function on ApexKit. |
| `http 404 … Script not found` | the function is not deployed at that origin (or `GATEWAY_SCRIPT_NAME` differs). |
| `a JSON answer` | the path served an error or a catalogue document, not the sealed file. |
| `decrypt FAILED` | the container is fine and the key is wrong: the gateway's `APEX_WORKSPACE_KEY` (or the app's own `workspaceKey`, which wins) must equal the build key, and a passphrase is hashed, so `MyKey` ≠ ` mykey `. |
| `verdict      Rejected: workspace key expired on …` | the app's licence (`expires_at`) has passed; renew it in the dashboard. |
| `verdict      Rejected: workspace is pinned to another device (your App ID: …)` | `access.pinnedAppIds` does not list this install; pass `--app-id` from `⋮ → Developer diagnostics`. |
| `verdict      Rejected: not a workspace bundle (…)` | the sealed payload decodes to something `WorkspaceBundleCodec` refuses — the parenthesis is its own complaint (bad `format`, an id outside `[a-z0-9_]{2,40}`, a missing hub, cards without `name`/`body`). |
| `payload      a ZIP archive` | the gateway sealed the uploaded archive instead of the packed bundle: upload `bundleBase64` (`{ "bundleBase64": "…" }`), which is what the dashboard sends. |
| `verdict      accepted …` | the container, the key and the licence all hold — a phone that still refuses is running a build with a different key (a dev APK has none) or fetched a stale link. |

`workspace.bin` is smaller than the upload on purpose: an 11-file folder is ~106 KB zipped and the
packed bundle is ~117 KB of JSON, which gzip seals to ~18 KB. A small `workspace.bin` is normal;
the probe's `contents` line is what proves the cards and collections survived.

### The app row's identity and key beat the bundle

Two dashboard fields are stamped into every sealed `workspace.bin`, so a wrong value there breaks
every install while the upload looks fine:

- **Manifest id** — must be `[a-z0-9_]{2,40}` (the handset's `WorkspaceBundleCodec.validateManifest`).
  `test-1` is refused with a `422` and a `suggestion` (`test_1`); a legacy row that carries a dashed
  id no longer poisons the bundle, because `injectWorkspaceControls` keeps the authored id in that
  case. An empty field is right: the id is read from the uploaded tree.
- **Workspace key** — an app's own key **beats** `APEX_WORKSPACE_KEY`. Leave it empty unless you
  mean to override the deployment key, and remember a passphrase is hashed while 64 hex characters
  are used as raw bytes, so `MyKey` ≠ the hex of the same name.

### What the gateway verifies before it publishes

`packWorkspaceUpload` scans the zip (`workspace.json`, the hub card, `cards.order`, the collections
index, the tool catalog, icons) and refuses a tree with issues. It also applies the handset's own
manifest rules — `WorkspaceBundleCodec.validateManifest` — so a `workspace.json` with a dashed or
spaced `id`, a foreign `format` or a non-array `capabilities` is a `422` at upload instead of a
"Scan failed" on every phone. Licence, expiry and identity are never taken from the upload: they
are stamped at read time from the app row (`injectWorkspaceControls`).

`node --test apps/gateway/scripts/probe-workspace-bin.test.mjs` runs the probe's own tests.

## Local development

```bash
pnpm apexkit:fetch
pnpm -C apps/gateway run v1:dev  # ApexKit :8090, deploy v1, Vite :3100
```

`v1/scripts/apexkit-dev.sh` keeps ApexKit's data in `apps/gateway/.data/apexkit` (gitignored), so a
re-created database is one `rm -rf` away. `v1/scripts/dev.sh` re-deploys the bundle on start, so the
script under test is always the one on disk.

## Upgrading

- **Script change** — `node apps/gateway/v2/deploy.mjs` (v2) or `pnpm -C apps/gateway run v1:deploy` (v1). The upload
  replaces the script in place; ApexKit keeps its collections and documents.
- **Key rotation** — set the new `APEX_WORKSPACE_KEY` on ApexKit and rebuild the APK with the same
  value. `workspace.bin` is sealed on read, so nothing needs re-uploading.
- **ApexKit upgrade** — stop, replace the binary, start. The data directory is the upgrade path;
  the script lives in it.

## Troubleshooting

| symptom | cause |
| --- | --- |
| `404 unknown route "/api/v1/run/gateway/api/…"` | the script was never deployed, or `GATEWAY_SCRIPT_NAME` differs from the URL |
| `503` on `/api/apps/**` | `GATEWAY_ADMIN_TOKEN` is empty on the deployment |
| handset rejects a `workspace.bin` with no reason | run the probe above first: an expired studio URL, a 404 script and a key mismatch all look identical on a phone |
| a studio URL (`*.studios.litng.ai`) worked yesterday | those URLs are session-bound; deploy the function to ApexKit and share that URL instead |
| install links point at `127.0.0.1` / `localhost` | the proxy rewrote `Host`; set `GATEWAY_PUBLIC_URL` (see [step 3](#3-configure-the-deployment)); `/api/health` flags it as `publicUrlLoopback` |
| `404 this gateway has no workspace key` | `APEX_WORKSPACE_KEY` unset and the app has no `workspaceKey` |
| catalogue is empty | no app has a **verified** version |
| `workspace.bin` opens to garbage on the handset | the APK key and the deployment key differ |
| share QR points at `127.0.0.1` | open the dashboard over the LAN address the handset can reach |
| webhook never arrives | the endpoint is not reachable from ApexKit; deliveries are one attempt with a 2.5 s timeout |
