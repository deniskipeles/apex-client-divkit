# Apex Gateway v1 (`@apex/gateway`)

Publishes workspace bundles to the handset, as an **ApexKit edge function**.

> **This is the legacy target.** It predates the sandbox's Node compatibility layer, so it
> inlines everything with esbuild, hand-rolls SHA-256 and gzip, and carries a wasm AES cipher.
> [`../v2`](../v2) is the same gateway written as one TypeScript file for current ApexKit
> (Hono + `node:crypto`); both answer the same HTTP contract, and this one stays until every
> deployment runs the newer binary.

A workspace is authored as plain JSON (`workspace.json` + `card.json` + `tools/*` +
`collections/*`, exactly what `apps/dev-server` produces). The gateway stores that JSON, lets an
operator **verify** a version, and only then serves it — as `index.json` for the dev channel and
as an `APXW` `workspace.bin` for the prod channel.

There is no server to deploy. The gateway is one JavaScript module that runs **inside ApexKit's
QuickJS sandbox**, so ApexKit is not a database behind a Node process — it is the whole runtime:
it stores the catalogue, holds the uploaded documents, mints the accounts and executes this
script at `<origin>/api/v1/run/gateway/<path>`. The React dashboard in `../client/` is a static SPA
that talks to that URL.

```
author (JSON)                 ApexKit + edge function                   handset
     │                                 │                                     │
     │  POST …/gateway/api/apps/<uid>/schemas                                │
     ├────────────────────────────────▶│ apps + json_schemas ($db)           │
     │  (stored, verified = false)     │  + document ($files)                │
     │                                 │                                     │
     │  POST …/schemas/:id/verify      │                                     │
     ├────────────────────────────────▶│ app.version = schema.version        │
     │                                 │ webhook: schema.verified            │
     │                                 │                                     │
     │                                 │  GET …/gateway/api/workspaces       │
     │                                 │◀────────────────────────────────────┤
     │                                 │  GET …/<slug>/index.json            │
     │                                 │◀────────────────────────────────────┤
     │                                 │  GET …/<slug>/workspace.bin         │
     │                                 │◀────────────────────────────────────┤
```

## The edge function

ApexKit scripts are single-file ES modules with a default export:

```js
export default async function (req) { return new Response('…') }
```

`scripts/build-edge.mjs` bundles `edge/src/main.ts` into exactly that — esbuild inlines `uqr`,
the AES-256-GCM wasm module ships as base64, and the build refuses to write a bundle that
mentions a `node:` builtin. `scripts/deploy.mjs` creates the four collections and upserts the
script by name.

What the sandbox provides — and therefore all the code may use:

| global | used for |
| --- | --- |
| `$db.records` / `$db.users` | the four collections, paginated; ApexKit's own accounts |
| `$files.save` / `$files.read` | the uploaded bundle documents (base64) |
| `$env.get` | `GATEWAY_ADMIN_TOKEN`, `APEX_WORKSPACE_KEY`, `GATEWAY_ADMIN_EMAILS`, `BASE_URL`, `GATEWAY_PUBLIC_URL` |
| `$util.hash` / `$util.hmac` / `$util.uuid` | digests for webhook signatures |
| `$zip` | deflate, reused as the gzip member inside `APXW` |
| `req.auth` | the user ApexKit already verified from the bearer token |
| `fetch` | webhook delivery |
| `WebAssembly.instantiate` | the cipher (base64 module, 16 MiB memory) |

Two things the sandbox does **not** have, and which the port therefore replaces:

- **`crypto.subtle.encrypt`** — the AES-GCM primitive is missing, so `edge/tools/apexw.c` is a
  freestanding implementation compiled to `apexw.wasm` (`clang --target=wasm32 -nostdlib`).
  `tests/apexw.test.ts` seals with it and opens with `@apex/workspace-bin`, and opens containers
  that package sealed, so the two ciphers are proven equal.
- **A session store** — there is no cookie jar, so the ApexKit token *is* the session: the
  dashboard keeps it and sends it as `Authorization: Bearer`. ApexKit's login route verifies the
  password; the gateway only adds roles and provisions accounts.

ApexKit re-serialises a JSON request body (compact, keys sorted), so a stored document's `sha256`
is the digest of the canonical JSON rather than of the file on disk. What is served parses to
exactly what was uploaded.

Three traps cost a debugging session each, and all three are pinned by tests:

- **`$env.get` is async.** Read without `await` it yields a Promise, every setting becomes `''`,
  and the deployment silently loses its admin token and `.bin` key. `edge/src/context.ts` awaits
  each read.
- **An `AbortSignal` in a `fetch` init segfaults the runtime.** Webhook delivery races a timer
  (`withTimeout`) instead; `tests/webhooks.test.ts` asserts no `signal` reaches `fetch` and that
  the deadline still fires.
- **`$files.save(name, base64, contentType)` renames the file** to `<uuid>.<ext>` and returns the
  stored name — that return value is what belongs in the record.

## Quick start

```bash
pnpm apexkit:fetch            # prebuilt ApexKit binary -> artifacts/apexkit/apexkit
pnpm -C apps/gateway dev      # ApexKit :8090 + deploy the script + dashboard :3100
```

`scripts/dev.sh` starts ApexKit, builds the bundle, deploys it and runs Vite. Open
<http://localhost:3100> and sign in with an ApexKit admin account (`admin@apexkit.io` /
`password` on a fresh instance; `GATEWAY_ADMIN_EMAILS` decides who sees the admin console).
For the dev APK set `GATEWAY_URL=http://10.0.2.2:8090/api/v1/run/gateway/api/workspaces`
(emulator) or the workstation's LAN address, then launcher → dev tools → **Browse**.

Deploying elsewhere is the same two commands against that ApexKit:

```bash
APEXKIT_URL=https://apexkit.example.com APEXKIT_EMAIL=… APEXKIT_PASSWORD=… \
  node apps/gateway/v1/scripts/deploy.mjs
```

The binary is downloaded, never built: `scripts/fetch-apexkit.sh` takes
`<arch>-unknown-linux-musl` (static, the default) or `<arch>-apple-darwin` from
[the ApexKit releases](https://github.com/deniskipeles/apexkit/releases) — pinned to
`v0.1.0-beta.3`, `APEXKIT_VERSION` overrides the tag, `--small` picks the size-optimised flavour,
`APEXKIT_LIBC=gnu` the dynamic build — and checks it against `checksums.txt`. The tag is stamped
in `artifacts/apexkit/.release`, so bumping the pin re-downloads instead of reusing the old
binary (`--force` overrides either way).

### Publish an authored workspace

The dev-server's `/api/workspaces/<slug>/index.json` **is** the document the gateway stores, so
publishing is one command:

```bash
pnpm dev:dev-server        # authoring server on :3000
GATEWAY_ADMIN_TOKEN=… GATEWAY_URL=http://127.0.0.1:8090/api/v1/run/gateway \
  pnpm gateway:publish -- \
  --app owner-pos --bundle http://localhost:3000/api/workspaces/owner-pos/index.json --verify
```

`--bundle` also takes a file. `--version` defaults to `manifest.version`, else the dev-server's
`meta.version` (`1.7.0` from `{major, minor, patch}`), and can be omitted entirely for bundles that
carry one. Without `--verify` the upload stays unpublished, which is the review state the
dashboard shows. `GATEWAY_ADMIN_TOKEN` is either the deployment's machine token or an ApexKit
admin's bearer token.

### Environment

Set these on the **ApexKit** deployment (`$env.get` is the only route to a secret in the sandbox):

| Variable | Meaning |
| --- | --- |
| `GATEWAY_ADMIN_TOKEN` | bearer token for `/api/apps/**`. **Empty disables the admin API (503).** |
| `APEX_WORKSPACE_KEY` | default `APXW` key: 64 hex, base64 (32 bytes) or a passphrase (SHA-256) |
| `GATEWAY_ADMIN_EMAILS` | comma-separated emails that always get the admin console |
| `GATEWAY_PUBLIC_URL` | public base for share links / QR (defaults to `<origin>/api/v1/run/gateway`) |
| `BASE_URL` | ApexKit's own base URL, when the script must reach it by an internal name |

Build and deploy variables (not read by the script):

| Variable | Meaning |
| --- | --- |
| `APEXKIT_URL` | ApexKit base URL (default `http://127.0.0.1:8090`) |
| `APEXKIT_EMAIL` / `APEXKIT_PASSWORD` | admin login for `deploy.mjs` (defaults match ApexKit's first-run admin) |
| `APEXKIT_TOKEN` | skip the login round trip |
| `GATEWAY_SCRIPT_NAME` | script name to upsert (default `gateway`) |
| `VITE_APEX_EDGE_URL` | dashboard API base, baked in at build time (default `/api/v1/run/gateway`) |

## Accounts and sessions

Accounts are **ApexKit users** — the gateway never stores a password. `POST /api/auth/register`
creates the user through `$db.users.create` and then logs in, so the reply carries the same token
ApexKit would mint for its own login route. `POST /api/auth/login` forwards the credentials to
ApexKit and returns `{user, token}`; the dashboard keeps that token and sends it on every call,
and `logout` drops it client-side.

A user is an admin when their email is in `GATEWAY_ADMIN_EMAILS` **or** their ApexKit role is
`admin` (the ops account). The promotion is applied on **every** request, not only at login, so a
promoted account does not fall back to `client` on its next call. `GATEWAY_ADMIN_TOKEN` still
works for CI, and admin routes accept either credential.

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

Four collections, created by `deploy.mjs` (and reconciled by `ensureCollections` if a stored
schema predates a field the gateway now needs):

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
| `sha256` | string | digest of the stored bytes (also the ETag) |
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
`engine/workspace/WorkspaceCipher.kt` decrypts. An app's own `workspaceKey` wins over the gateway
default, which lets one gateway serve several prod APKs built with different keys.

## HTTP API

Admin routes (`/api/apps/**`, `/api/admin/**`) accept either an ApexKit bearer token whose user
is an admin or `Authorization: Bearer $GATEWAY_ADMIN_TOKEN`. `/api/me/**` requires a token. The
workspace routes are public because a handset has no credentials — verification, expiry and
revocation are what gate them. Every reply carries `access-control-allow-origin: *` and an
`OPTIONS` preflight is answered, so the dashboard can run on its own origin.

Paths below are relative to the function's base, `<origin>/api/v1/run/gateway`.

| method | path | auth | purpose |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | – | create an ApexKit user, return its token |
| `POST` | `/api/auth/login` | – | credentials → `{user, token}` |
| `POST` | `/api/auth/logout` | – | `{ok:true}` (the client drops the token) |
| `GET` | `/api/auth/me` | – | the token's user, or `null` |
| `GET` | `/api/me/overview` | token | workspace/request/ticket counts |
| `GET` | `/api/me/workspaces` | token | owned workspaces with status and days left |
| `GET`/`POST` | `/api/me/requests` | token | list / raise a workspace request |
| `GET`/`POST` | `/api/me/complaints` | token | list / raise a ticket |
| `PATCH` | `/api/apps/:uid/license` | admin | owner, expiry, revoke, plan |
| `GET` | `/api/admin/users` | admin | ApexKit accounts |
| `GET` | `/api/admin/requests` | admin | every request |
| `POST` | `/api/admin/requests/:id/decide` | admin | `{status, note?, expiresAt?}` → provisions the app |
| `GET` | `/api/admin/complaints` | admin | every ticket |
| `PATCH` | `/api/admin/complaints/:id` | admin | `{status?, note?}` |
| `GET` | `/api/health` | – | liveness + collection list + key status |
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
GATEWAY=http://127.0.0.1:8090/api/v1/run/gateway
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

Delivery happens inside the request, because a sandbox isolate has no `waitUntil`: one attempt
with a 2.5 s timeout, recorded on the app newest-first and capped at 25, so a slow receiver costs
the upload a moment but never hangs it.

## Dashboard

React + Vite, built into `public/` and served by any static host next to ApexKit. It calls the
edge function directly (`VITE_APEX_EDGE_URL`, default `/api/v1/run/gateway`), so the same build
works behind a reverse proxy and on a separate origin. `pnpm dev:client` gives HMR on `:3100`
and proxies `/api` to ApexKit on `:8090`.

- **sign in / create account** against ApexKit; the token is kept in `localStorage`
- **overview**: workspace, request and ticket counts, recent activity
- **workspaces**: licensed cards with status, expiry countdown and download/QR actions
- **requests** and **complaints**: raise them, track the decision and the team's response
- **admin console** (admins only): apps table, per-app licence editor (owner, expiry, revoke,
  plan), upload (version auto-filled from `manifest.version`), verify / reject / delete,
  delivery URLs, webhook endpoints and the delivery log, plus request approval and ticket triage

## Deploy

There is no gateway server and no platform preset: the deployable artifact is
`edge/dist/gateway.mjs` and the host is ApexKit. The full guide — provisioning ApexKit, its
environment, the dashboard host, TLS and the smoke test — is
[`docs/deployment/gateway.md`](../../docs/deployment/gateway.md).

```bash
pnpm -C apps/gateway run build      # vite build + bundle + smoke the bundle
APEXKIT_URL=… APEXKIT_TOKEN=… node apps/gateway/v1/scripts/deploy.mjs
```

ApexKit is the stateful service: its data directory holds the catalogue and the uploaded
bundles. Back it up, and keep it behind TLS or on a private network.

## Security notes

- Admin routes **fail closed**: no `GATEWAY_ADMIN_TOKEN` and no admin account, no admin API.
- The public surface only ever returns the published, verified version; unverified uploads are
  unreachable even by guessing the slug.
- The plaintext bundle is not secret: it is served as `index.json` to any caller. Only the
  `.bin` is confidential, and only because it is sealed with the workspace key.
- The workspace key is read from `$env` inside the sandbox; it never reaches the browser or a
  card.
- ApexKit's `/api/v1/storage/file/<name>` is readable without a token in the current binary, so
  do not put credentials in a bundle and do not expose ApexKit directly.
- Per-app `workspaceKey` keeps one compromised key from unsealing every app.

## Tests

```bash
pnpm -C apps/gateway test          # vitest: service, licensing, router, store, webhooks, cipher
pnpm -C apps/gateway typecheck     # tsc --noEmit
pnpm -C apps/gateway build         # vite build + bundle + smoke (loads edge/dist like ApexKit)
pnpm -C apps/gateway e2e           # against a live ApexKit with the script deployed
```

`tests/router.test.ts` drives the real `handle()` through every route with an in-memory
repository, including multipart upload, ETag/304, the catalogue and the share QR.
`tests/apexw.test.ts` seals with the committed wasm and opens with `@apex/workspace-bin`, and the
other way round. `scripts/smoke-edge.mjs` imports the **built bundle**, stubs the sandbox globals
and runs publish → verify → serve → decrypt, so the artifact that gets uploaded is covered.
`scripts/e2e.mjs` does the same over HTTP against a deployed instance.

## Layout

```
apps/gateway
├── edge/
│   ├── src/main.ts                default export: the edge function
│   ├── src/router.ts              route table + CORS + error mapping
│   ├── src/service.ts             publish/verify/serve, licensing, requests rules
│   ├── src/store.ts               EdgeRepository: $db + $files
│   ├── src/session.ts, auth.ts    req.auth → roles; registration and login
│   ├── src/apexw.ts, wasm.ts      the APXW container and its wasm cipher
│   ├── src/gzip.ts, sha256.ts     deflate/gzip and a synchronous SHA-256
│   ├── src/platform.ts            bytes/base64/hex/uuid/hmac for the sandbox
│   ├── src/webhooks.ts            signed delivery + retries + log
│   ├── src/collections.ts         the four collection definitions (deploy reads them)
│   ├── src/generated/apexw-wasm.ts  base64 module, generated from tools/apexw.wasm
│   └── tools/apexw.c, apexw.wasm  AES-256-GCM for a runtime without crypto.subtle
├── client/src/                    React dashboard: pages/ (overview, workspaces, requests,
│                                  complaints, admin) + components/ (auth, ui, panels)
├── scripts/                       build-edge.mjs, deploy.mjs, smoke-edge.mjs, dev.sh,
│                                  apexkit-dev.sh, fetch-apexkit.sh, publish.mjs, e2e.mjs
└── tests/                         vitest suites + in-memory repository + wasm sealer
```
