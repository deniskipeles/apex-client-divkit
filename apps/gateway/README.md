# Apex Gateway (`@apex/gateway`)

Publishes workspace bundles to the handset.

A workspace is authored as plain JSON (`workspace.json` + `card.json` + `tools/*` +
`collections/*`, exactly what `apps/dev-server` produces). The gateway stores that JSON,
lets an operator **verify** a version, and only then serves it — as `index.json` for the dev
channel and as an `APXW` `workspace.bin` for the prod channel.

Storage is [ApexKit](https://github.com/deniskipeles/apex-kit) (the BaaS: collections, records,
file storage). The gateway is a Nitro server with a React dashboard; it runs the prebuilt
ApexKit binary, nothing is compiled from Rust here.

Around that publishing core sits the customer surface: ApexKit accounts sign in to a dashboard,
ask for a workspace, get one assigned with an expiry date, and raise support tickets. Admins get
a console for versions, licences, requests and complaints. The whole thing runs on **Cloudflare
Pages** (workerd) as well as Node — the sealer uses WebCrypto and `CompressionStream`, never
`node:crypto` or `node:zlib`, so the same bundle serves both.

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
| `SESSION_SECRET` | HMAC key for the session cookie; defaults to a SHA-256 of the admin token |
| `GATEWAY_ADMIN_EMAILS` | comma-separated emails that always get the admin console |
| `PORT` | Nitro port (default 3000; the dev script uses 3100) |

On Cloudflare these are Pages secrets/bindings of the same names; `env.ts` reads them from the
worker's `env` first and `process.env` second.

The gateway logs into ApexKit once per process and reuses the token; a 401 forces one re-login.

## Accounts and sessions

Accounts are **ApexKit users** — the gateway never stores a password. `POST /api/auth/register`
creates the user through the ApexKit admin API, `POST /api/auth/login` exchanges the credentials
for an ApexKit token and then throws the token away: what the browser keeps is an HMAC-signed
`apex_session` cookie (HttpOnly, SameSite=Lax, `Secure` on https, 7 days). The worker holds no
session store, so a signed cookie is what makes "stay signed in" survive across isolates.

A user is an admin when their email is in `GATEWAY_ADMIN_EMAILS` **or** their ApexKit role is
`admin` (the ops account). Everything else is a client: they see their own workspaces, requests
and tickets, and nothing else. The legacy `GATEWAY_ADMIN_TOKEN` bearer still works for CI, and
admin routes accept either credential.

## Licensing

A workspace is licensed to an account, optionally until a date, and can be revoked:

| control | field | effect |
| --- | --- | --- |
| owner | `owner_id` / `owner_email` | the only client whose dashboard lists it |
| expiry | `expires_at` | `410` on `index.json` / `workspace.bin`, hidden from the catalogue |
| revoke | `revoked` | `403` on both, hidden from the catalogue, independent of the date |
| plan | `plan` | free-form label (`standard`, `pro`, …) |

Status is computed at read time (`draft` → `active` → `expired` / `revoked`), so no cron job has
to flip a flag and an expiry can be undone by clearing the date.

## Requests and complaints

- `POST /api/me/requests` raises a workspace request (name, slug, platform, description). One
  pending request per account, and a slug cannot be claimed twice while it is requested or taken.
- Approving provisions the app from the request (slug → uid, owner = requester, 30-day licence
  unless a date is given) and records the decision. Rejecting just records it.
- `POST /api/me/complaints` raises a ticket with a category, severity and optional workspace.
  Admins move it through `open → in_progress → resolved → closed` and leave a response the
  requester sees on their dashboard.

## Collections

Four collections, created on first request (`ensureCollections`) and reconciled if a stored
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
| `owner_id` / `owner_email` | string | the licensed account |
| `expires_at` | date | licence expiry; empty means perpetual |
| `revoked` | boolean | kill switch, checked before the date |
| `plan` | string | licence label (`standard` by default) |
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

### `workspace_requests`

| field | type | notes |
| --- | --- | --- |
| `user_id` / `email` | string | the requester |
| `name` / `slug` | string | display name and the uid the app will get |
| `description` / `platform` | text | what they asked for |
| `status` | enum | `pending` → `approved` / `rejected` |
| `admin_note` | text | shown to the requester |
| `app_uid` | string | the provisioned app |
| `decided_at` | date | |

### `complaints`

| field | type | notes |
| --- | --- | --- |
| `user_id` / `email` | string | who raised it |
| `subject` / `message` | text | |
| `category` / `severity` | string | `bug`, `licence`, `delivery`, `billing`, `other` / `low`, `normal`, `high` |
| `app_uid` | string | optional workspace the ticket is about |
| `status` | enum | `open`, `in_progress`, `resolved`, `closed` |
| `admin_note` | text | the team's response |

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

Admin routes (`/api/apps/**`, `/api/admin/**`) accept either the `apex_session` cookie of an
admin user or `Authorization: Bearer $GATEWAY_ADMIN_TOKEN`. `/api/me/**` requires a session. The
workspace routes are public because a handset has no credentials — verification, expiry and
revocation are what gate them.

| method | path | auth | purpose |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | – | create an ApexKit user, set the session cookie |
| `POST` | `/api/auth/login` | – | credentials → session cookie |
| `POST` | `/api/auth/logout` | session | clear the cookie |
| `GET` | `/api/auth/me` | – | the signed-in user, or `null` |
| `GET` | `/api/me/overview` | session | workspace/request/ticket counts |
| `GET` | `/api/me/workspaces` | session | owned workspaces with status and days left |
| `GET`/`POST` | `/api/me/requests` | session | list / raise a workspace request |
| `GET`/`POST` | `/api/me/complaints` | session | list / raise a ticket |
| `PATCH` | `/api/apps/:uid/license` | admin | owner, expiry, revoke, plan |
| `GET` | `/api/admin/users` | admin | ApexKit accounts |
| `GET` | `/api/admin/requests` | admin | every request |
| `POST` | `/api/admin/requests/:id/decide` | admin | `{status, note?, expiresAt?}` → provisions the app |
| `GET` | `/api/admin/complaints` | admin | every ticket |
| `PATCH` | `/api/admin/complaints/:id` | admin | `{status?, note?}` |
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

React + Vite, built into `public/` (Node) or `dist/` (Cloudflare) and served by the same Nitro
process — no CORS, no second origin. `pnpm build:client` for a standalone build, `pnpm dev:client`
for HMR against a running gateway on `:3100` (Vite proxies `/api`).

- **sign in / create account** against ApexKit, then a session cookie
- **overview**: workspace, request and ticket counts, recent activity
- **workspaces**: licensed cards with status, expiry countdown and download/QR actions
- **requests** and **complaints**: raise them, track the decision and the team's response
- **admin console** (admins only): apps table, per-app licence editor (owner, expiry, revoke,
  plan), upload (version auto-filled from `manifest.version`), verify / reject / delete,
  delivery URLs, webhook endpoints and the delivery log, plus request approval and ticket triage

## Deploy

The full platform guide — Render, Vercel, Cloudflare Pages, Cloudflare Workers and Netlify —
is [`docs/deployment/gateway.md`](../../docs/deployment/gateway.md). It covers the shared
ApexKit requirement, environment variables, per-platform build commands, persistent-storage
caveats and a post-deploy smoke test.

| target | build | output |
| --- | --- | --- |
| Render | `pnpm -C apps/gateway build:render` | `.output/` |
| Vercel | `pnpm -C apps/gateway build:vercel` | `.vercel/output/` |
| Cloudflare Pages | `pnpm -C apps/gateway build:cf` | `dist/` |
| Cloudflare Workers | `pnpm -C apps/gateway build:cf-worker` | `.output/` |
| Netlify | `pnpm -C apps/gateway build:netlify` | `dist/` + `.netlify/functions-internal/` |

`render.yaml` (repository root), `vercel.json`, `netlify.toml` and `wrangler.worker.toml`
(in this directory) hold the platform settings. ApexKit is always the stateful service; the
gateway itself needs no disk.

### Cloudflare Pages (workerd)

```bash
pnpm -C apps/gateway build:cf           # vite build + nitro build --preset cloudflare-pages -> dist/
pnpm -C apps/gateway preview:cf         # wrangler pages dev dist (reads .dev.vars)
pnpm -C apps/gateway deploy:cf          # wrangler pages deploy dist
```

`wrangler.toml` pins `pages_build_output_dir = "dist"`, `compatibility_date` and the
`nodejs_compat` flag (Nitro/h3 reference a few Node shims; the gateway itself does not). Set the
secrets once with `wrangler pages secret put <NAME>` — the same names as the env table above.
ApexKit must be reachable over https from the worker; it cannot be `127.0.0.1`.

Nothing in the request path is Node-specific: `runtime.ts` holds the WebCrypto/SHA-256/HMAC/uuid
primitives, the sealer uses `CompressionStream`, and webhooks are awaited with `waitUntil` when
the platform provides it. `scripts/e2e-cloudflare.mjs` proves it against the built worker —
register, approve, publish, decrypt the sealed `.bin` with Node's crypto, expire, revoke, restore.

### Node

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
pnpm -C apps/gateway test          # vitest: service, licensing, sessions, webhooks, bin compat
pnpm -C apps/gateway typecheck     # tsc --noEmit
pnpm -C apps/gateway e2e           # against a running Node stack (scripts/e2e.mjs)
pnpm -C apps/gateway build:cf && pnpm -C apps/gateway preview:cf &
node apps/gateway/scripts/e2e-cloudflare.mjs   # the same flow against the worker
```

`scripts/e2e.mjs` drives the real HTTP surface: create app → upload → assert `404` while
unverified → verify → assert `index.json` is byte-identical and `workspace.bin` decrypts →
assert the catalogue lists it → assert the signed webhook arrived → reject → assert `404`.

## Layout

```
apps/gateway
├── server/
│   ├── middleware/gateway.ts      context per request + admin gate
│   ├── routes/api/**              auth, me, admin, apps, schemas, webhooks, workspaces
│   └── utils/
│       ├── apexkit.ts             ApexKit REST client (auth cache, pagination, storage)
│       ├── repo.ts                ApexKitRepository: apps, schemas, requests, complaints
│       ├── service.ts             publish/verify/serve, licensing, requests rules
│       ├── auth.ts, session.ts    registration, roles, HMAC session cookie
│       ├── runtime.ts             Web-API primitives (sha256, hmac, uuid, hex)
│       ├── webhooks.ts            signed delivery + retries + log
│       ├── env.ts, http.ts, types.ts, context.ts
├── client/src/                    React dashboard: pages/ (overview, workspaces, requests,
│                                  complaints, admin) + components/ (auth, ui, panels)
├── scripts/                       fetch-apexkit.sh, dev.sh, e2e.mjs, e2e-cloudflare.mjs
├── wrangler.toml                  Cloudflare Pages project + nodejs_compat
├── wrangler.worker.toml           Cloudflare Workers project + ASSETS binding
├── vercel.json                    Vercel Build Output API build
├── netlify.toml                   Netlify function + static dashboard build
└── tests/                         vitest suites + in-memory repository
```
