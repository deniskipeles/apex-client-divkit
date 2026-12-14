# Apex Gateway (`@apex/gateway`)

Publishes workspace bundles to the handset.

A workspace is authored as plain JSON (`workspace.json` + `card.json` + `tools/*` +
`collections/*`, exactly what `apps/dev-server` produces). The gateway stores that JSON,
lets an operator **verify** a version, and only then serves it — as `index.json` for the dev
channel and as an `APXW` `workspace.bin` for the prod channel.

Storage is [ApexKit](https://github.com/deniskipeles/apex-kit) (the BaaS: collections, records,
file storage). The gateway is a Nitro server with a React dashboard; it runs the prebuilt
ApexKit binary, nothing is compiled from Rust here.

```
author (JSON)                     gateway (Nitro)                        handset
     │                                 │                                     │
     │  POST /api/apps/<uid>/schemas   │                                     │
     ├────────────────────────────────▶│ apps + json_schemas (ApexKit)       │
     │  (stored, verified = false)     │  + uploaded file in ApexKit storage │
     │                                 │                                     │
     │  POST .../verify                │                                     │
     ├────────────────────────────────▶│ app.version = schema.version        │
     │                                 │ webhook: schema.verified            │
     │                                 │                                     │
     │                                 │  GET /api/workspaces/index.json     │
     │                                 │◀────────────────────────────────────┤
     │                                 │  GET .../<slug>/index.json          │
     │                                 │◀────────────────────────────────────┤
     │                                 │  GET .../<slug>/workspace.bin       │
     │                                 │◀────────────────────────────────────┤
```

## Quick start

```bash
pnpm apexkit:fetch            # prebuilt ApexKit binary -> artifacts/apexkit/apexkit
cp apps/gateway/.env.example apps/gateway/.env

# ApexKit on :8090 (data in apps/gateway/.data/apexkit) + gateway on :3100
pnpm apexkit:dev
```

Open <http://localhost:3100>, paste `GATEWAY_ADMIN_TOKEN`, and upload a bundle. For the dev APK,
set `GATEWAY_URL=http://10.0.2.2:3100/api/workspaces` (emulator) or the workstation's LAN address
(real device), then launcher → dev tools → **Browse**.

The binary is downloaded, never built: `scripts/fetch-apexkit.sh` resolves
`<arch>-unknown-linux-{gnu,musl}` or `<arch>-apple-darwin` from the release the ApexKit README
lists (`APEXKIT_VERSION` overrides the tag, `--small` picks the size-optimised flavour) and
checks it against `checksums.txt`.

### Publish an authored workspace

The dev-server's `/api/workspaces/<slug>/index.json` **is** the document the gateway stores, so
publishing is one command:

```bash
pnpm dev:dev-server        # authoring server on :3000
GATEWAY_ADMIN_TOKEN=… pnpm gateway:publish -- \
  --app owner-pos --bundle http://localhost:3000/api/workspaces/owner-pos/index.json --verify
```

`--bundle` also takes a file. `--version` defaults to `manifest.version`, else the dev-server's
`meta.version` (`1.7.0` from `{major, minor, patch}`), and can be omitted entirely for bundles that
carry one. Without `--verify` the upload stays unpublished, which is the review state the dashboard
shows.

### Environment

| Variable | Meaning |
| --- | --- |
| `APEXKIT_URL` | ApexKit base URL (default `http://127.0.0.1:8090`) |
| `APEXKIT_EMAIL` / `APEXKIT_PASSWORD` | admin login (defaults match ApexKit's first-run admin) |
| `APEXKIT_TOKEN` | skip the login round trip |
| `GATEWAY_ADMIN_TOKEN` | bearer token for `/api/apps/**`. **Empty disables the admin API (503).** |
| `APEX_WORKSPACE_KEY` | default `APXW` key: 64 hex, base64 (32 bytes) or a passphrase (SHA-256) |
| `GATEWAY_PUBLIC_URL` | origin used in share links / QR (defaults to the request origin) |
| `PORT` | Nitro port (default 3000; the dev script uses 3100) |

The gateway logs into ApexKit once per process and reuses the token; a 401 forces one re-login.

## Collections

Two collections, created on first request (`ensureCollections`) and reconciled if a stored
schema predates a field the gateway now needs:

### `apps`

| field | type | notes |
| --- | --- | --- |
| `uid` | string | slug, `^[a-z0-9][a-z0-9_-]{1,48}$`, unique in the gateway |
| `name` | string | display name |
| `description` | text | shown as the catalogue subtitle |
| `version` | string | **published** version, empty until a version is verified |
| `schema_id` | string | ApexKit record id of the published `json_schemas` row |
| `verified` | boolean | whether a version is published |
| `manifest_id` | string | `manifest.id` from the bundle (`owner_pos`), also resolvable as a slug |
| `workspace_key` | string | per-app `APXW` key; falls back to `APEX_WORKSPACE_KEY` |
| `webhooks` | json | endpoint list (id, url, events, secret, active) |
| `webhook_log` | json | last 25 deliveries (event, ok, status, error, attempts, at) |
| `published_at` | date | when the current version was verified |

### `json_schemas`

| field | type | notes |
| --- | --- | --- |
| `app_id` | string | owning app `uid` |
| `name` | string | label (`owner-pos 1.4.0` unless given) |
| `version` | string | `1-32` chars of letters, digits, `.`, `_`, `+`, `-`; unique per app |
| `json_file` | string | ApexKit storage filename of the uploaded document |
| `sha256` | string | digest of the uploaded bytes (also the ETag) |
| `size` | number | byte length |
| `verified` | boolean | verified versions are served; unverified ones are not |
| `verified_at` | date | |
| `notes` | text | free-form, from the upload form |

## Verification model

Uploading is safe: the bytes land in storage and a row in `json_schemas`, and **nothing is
served**. `verify` is the publish action — it marks the version verified, points the app at it
(`version`, `schema_id`, `verified`, `published_at`) and fires `schema.verified`.

| rule | behaviour |
| --- | --- |
| unverified version requested | `404` (`index.json`, `workspace.bin`) |
| app without a verified version | absent from `/api/workspaces/index.json` |
| duplicate version uploaded | `409`, existing schema id in the error body |
| published version deleted | `409`; reject it first |
| published version rejected | app goes back to unpublished, `.bin`/`index.json` return `404` |
| `manifest.id` differs from `uid` | recorded on upload, both resolve |

`workspace.bin` is sealed **on read** from the published version, so the key can be rotated
without re-uploading: `APXW` | `1` | 12-byte nonce | AES-256-GCM(gzip(json)), the layout
`engine/workspace/WorkspaceCipher.kt` decrypts. An app's own `workspaceKey` wins over the
gateway default, which lets one gateway serve several prod APKs built with different keys.

## HTTP API

Admin routes (`/api/apps/**`) require `Authorization: Bearer $GATEWAY_ADMIN_TOKEN`; the
workspace routes are public because a handset has no credentials — verification state is what
gates them.

| method | path | auth | purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | – | liveness + ApexKit reachability + key status |
| `GET` | `/api/apps` | admin | apps with `schemaCount` and delivery URLs |
| `POST` | `/api/apps` | admin | create `{uid, name, description?, manifestId?, workspaceKey?}` |
| `GET` | `/api/apps/:uid` | admin | app, versions, webhooks, deliveries |
| `PATCH` | `/api/apps/:uid` | admin | rename / re-describe / set `workspaceKey` |
| `DELETE` | `/api/apps/:uid` | admin | delete the app and its version rows |
| `GET` | `/api/apps/:uid/schemas` | admin | version ledger |
| `POST` | `/api/apps/:uid/schemas` | admin | upload (multipart `file` + `version`/`name`/`notes`, or raw JSON body with `?version=`) |
| `GET` | `/api/apps/:uid/schemas/:id/download` | admin | the stored plaintext |
| `POST` | `/api/apps/:uid/schemas/:id/verify` | admin | verify + publish |
| `POST` | `/api/apps/:uid/schemas/:id/reject` | admin | un-verify (and unpublish if current) |
| `DELETE` | `/api/apps/:uid/schemas/:id` | admin | delete an unpublished version |
| `GET` | `/api/apps/:uid/webhooks` | admin | endpoints, deliveries, event names |
| `POST` | `/api/apps/:uid/webhooks` | admin | add `{url, events?, secret?}`; returns the signing secret |
| `DELETE` | `/api/apps/:uid/webhooks/:hid` | admin | remove an endpoint |
| `POST` | `/api/apps/:uid/webhooks/:hid/test` | admin | send a signed `ping` |
| `GET` | `/api/workspaces` and `/api/workspaces/index.json` | – | catalogue (`{count, workspaces[]}`) |
| `GET` | `/api/workspaces/:slug/index.json` | – | published bundle, plaintext |
| `GET` | `/api/workspaces/:slug/workspace.bin` | – | published bundle, `APXW` sealed |
| `GET` | `/api/workspaces/:slug/share` | – | `{url, qr}` for the QR panel |

`:slug` is the app `uid` or its `manifest.id`. `index.json`/`workspace.bin` send
`etag: "<sha256>"`, `x-apex-version`, `x-apex-sha256` and answer `304` on `If-None-Match`.

Upload from CI with curl:

```bash
curl -fsS -X POST "$GATEWAY/api/apps/owner-pos/schemas?version=1.4.0" \
  -H "Authorization: Bearer $GATEWAY_ADMIN_TOKEN" \
  -H 'content-type: application/json' \
  --data-binary @workspace-bundle.json

curl -fsS -X POST "$GATEWAY/api/apps/owner-pos/schemas/$SCHEMA_ID/verify" \
  -H "Authorization: Bearer $GATEWAY_ADMIN_TOKEN"
```

## Webhooks

Events: `app.created`, `app.updated`, `app.deleted`, `schema.uploaded`, `schema.verified`,
`schema.rejected`, `schema.deleted`; `ping` is only sent by the dashboard's **test** button.
An endpoint with no `events` receives all of them.

```http
POST https://example.com/hooks/apex
content-type: application/json
x-apex-event: schema.verified
x-apex-delivery: 6f1c…
x-apex-signature: sha256=<hex hmac-sha256 of the raw body, key = the endpoint secret>

{"event":"schema.verified","at":"2026-12-14T07:12:47Z","delivery":"6f1c…",
 "app":{"uid":"owner-pos","name":"Owner POS","manifestId":"owner_pos"},
 "data":{"schemaId":"schema-3","version":"1.4.0","sha256":"…","size":41233,
         "manifestId":"owner_pos","binUrl":"/api/workspaces/owner-pos/workspace.bin"}}
```

Verify before parsing (Node):

```js
import { createHmac, timingSafeEqual } from 'node:crypto'

const expected = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex')
const ok = timingSafeEqual(Buffer.from(expected), Buffer.from(req.headers['x-apex-signature']))
```

Deliveries are attempted three times (250 ms, 750 ms backoff) and recorded on the app, newest
first, capped at 25. The fan-out runs after the response (`waitUntil` when available), so a slow
receiver never delays an upload; use the dashboard's delivery table or the **test** button to
diagnose one.

## Dashboard

React + Vite, built into `public/` and served by the same Nitro process (no CORS, no second
origin). `pnpm build:client` for a standalone build, `pnpm dev:client` for HMR against a
running gateway on `:3100` (Vite proxies `/api`).

- token gate (stored in `localStorage`, sent as the bearer token)
- app list + create, per-app publish state
- upload (version auto-filled from `manifest.version`), verify / reject / delete, download
- delivery endpoints with copy buttons for the catalogue, `index.json`, `workspace.bin` and share
- webhook endpoints (add, reveal secret, test, remove) and the delivery log

## Deploy

```bash
pnpm -C apps/gateway run build          # vite build + nitro build -> .output/
GATEWAY_ADMIN_TOKEN=… APEX_WORKSPACE_KEY=… node apps/gateway/.output/server/index.mjs
```

Run ApexKit beside it (same host, private network) and point `APEXKIT_URL` at it; give its
storage directory a persistent volume — that volume holds the uploaded bundles. Put TLS in front
(the admin token is a bearer credential, and `workspace.bin` is only confidential because it is
sealed).

`docker-compose.yml` runs both: the ApexKit image fetches the same prebuilt binary
(`docker/apexkit.Dockerfile` → `scripts/fetch-apexkit.sh`), and the gateway image builds the
Nitro output.

```bash
GATEWAY_ADMIN_TOKEN=$(openssl rand -hex 24) \
APEX_WORKSPACE_KEY=$(openssl rand -hex 32) \
  docker compose -f apps/gateway/docker-compose.yml up --build
```

The volume `apexkit-data` is the system of record: back it up, and keep it across upgrades.

## Security notes

- Admin routes **fail closed**: no `GATEWAY_ADMIN_TOKEN`, no admin API.
- The public surface only ever returns the published, verified version; unverified uploads are
  unreachable even by guessing the slug.
- The plaintext bundle is not secret: it is served as `index.json` to any caller. Only the
  `.bin` is confidential, and only because it is sealed with the workspace key.
- ApexKit's `/api/v1/storage/file/<name>` is readable without a token in the current binary, so
  do not put credentials in a bundle and do not expose ApexKit directly; keep it behind the
  gateway on a private network.
- Per-app `workspaceKey` keeps one compromised key from unsealing every app.

## Tests

```bash
pnpm -C apps/gateway test          # vitest: client, service, webhook delivery (20 tests)
pnpm -C apps/gateway typecheck     # tsc --noEmit
pnpm -C apps/gateway e2e           # against a running stack (see scripts/e2e.mjs)
```

`scripts/e2e.mjs` drives the real HTTP surface: create app → upload → assert `404` while
unverified → verify → assert `index.json` is byte-identical and `workspace.bin` decrypts →
assert the catalogue lists it → assert the signed webhook arrived → reject → assert `404`.

## Layout

```
apps/gateway
├── server/
│   ├── middleware/gateway.ts      context per request + admin gate
│   ├── routes/api/**              health, apps, schemas, webhooks, workspaces
│   └── utils/
│       ├── apexkit.ts             ApexKit REST client (auth cache, pagination, storage)
│       ├── repo.ts                ApexKitRepository: apps + json_schemas
│       ├── service.ts             publish/verify/serve/catalogue rules
│       ├── webhooks.ts            signed delivery + retries + log
│       ├── env.ts, http.ts, types.ts, context.ts
├── client/                        React dashboard (Vite)
├── scripts/                       fetch-apexkit.sh, dev.sh, e2e.mjs
└── tests/                         vitest suites + in-memory repository
```
