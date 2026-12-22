# Gateway v2 — one edge function on current ApexKit

`gateway.ts` is the whole deployment. ApexKit transpiles the TypeScript per request (oxc, parsed
as TSX) and resolves the `https://` imports itself, so there is **no build step, no bundle and no
`node_modules`** in what ships. That is the difference from [`../v1`](../v1), which predates the
sandbox's Node compatibility layer and had to inline everything through esbuild, hand-roll
SHA-256 and gzip, and carry a wasm AES module.

```
apps/gateway/v2/
  gateway.ts        the edge function (Hono + node:crypto)
  collections.json  the four collections deploy.mjs creates (data, not code)
  deploy.mjs        upserts collections, then uploads gateway.ts by name
  e2e.mjs           starts a scratch ApexKit, deploys, checks the whole contract
  check.mjs         `tsc --noEmit` over gateway.ts (globals.d.ts supplies the sandbox surface)
```

## The runtime, as measured

Probed against the pinned `v0.1.0-beta.3` binary rather than assumed, because the differences
decide the design:

| Capability | v0.1.0-beta.3 | Consequence |
| :--- | :--- | :--- |
| TypeScript source | transpiled per request | `gateway.ts` is uploaded as-is |
| `import 'https://…'` | resolved and cached per process | Hono, fflate, `@noble/ciphers`, `uqr` load directly |
| `import '@/esm/hono'` | **absent** on this build | do not rely on the vendored module |
| `node:crypto` | `createHash`, `createHmac`, `randomBytes`, `randomUUID`, … | all hashing/HMAC/randomness |
| `node:crypto` ciphers | **absent** (`createCipheriv` is not exported) | AES comes from `@noble/ciphers` |
| `crypto.subtle` | `digest`, `importKey`, `sign`, `verify` only | **no** `encrypt`/`decrypt` |
| `node:zlib`, `CompressionStream` | **absent** | gzip comes from `fflate` |
| `$db`, `$files`, `$env`, `$util`, `$zip`, `$wasm` | present | storage and configuration |
| `Response` with a `Uint8Array` body | binary round-trips | `workspace.bin` is served as bytes |

So the file uses exactly four remote modules — but only **Hono is imported at module scope**:

```ts
import { Hono } from 'https://esm.sh/hono@4.6.14'
import { createHash, createHmac, randomBytes } from 'node:crypto'

const sealer = memo(async () => {
  const [fflate, aes] = await Promise.all([
    import('https://esm.sh/fflate@0.8.2'),
    import('https://esm.sh/@noble/ciphers@1.2.0/aes'),
  ])
  return { gzipSync: fflate.gzipSync, gcm: aes.gcm }
})
const qrRenderer = memo(async () => (await import('https://esm.sh/uqr@0.1.3')).renderSVG)
```

Versions are pinned: a remote module is fetched once per ApexKit process and cached forever, so
an unpinned `https://esm.sh/hono` would silently change under a running server.

**Module evaluation is charged to the request that triggers it, against the 1000 ms budget.**
Hono is fetched on the first request of a cold ApexKit process and that fetch is charged to the
same request, so a slow network can interrupt it — `deploy.mjs` therefore ends with one tolerated
`GET /api/health` (three attempts) that warms the module cache; every later request imports in ~5 ms.
Importing all four at module scope cost ~600 ms on a fast machine (`hono` ~350, `noble` ~145,
`fflate` ~50, `uqr` ~50) and over the budget on a GitHub runner, where the *first* request died
with `Error: interrupted` inside fflate's top-level code — a `500` on `GET /api/health`, which
needs none of them. Loading on first use means a cold start pays for Hono alone; the request that
seals a bin pays for the sealer once, and one that renders a QR pays for `uqr` once.

### Two TSX traps

Scripts are parsed as **TSX**, so `<` is a JSX tag by default:

- a generic arrow needs a trailing comma — `const list = <T,>(value: unknown): T[] => …`;
- type assertions must use `as`, never `<Foo>value`.

Either mistake surfaces as `expecting ';'` from the transpiler, not as a type error.

## Who may do what

Two kinds of people use the dashboard, and the gateway never stores either one's credentials:

| role | who | may |
| --- | --- | --- |
| `admin` | the app owner — an ApexKit `admin`, or an email in `GATEWAY_ADMIN_EMAILS` | everything: every workspace, verification, licences, and the developer budgets |
| `developer` | a workspace owner — any ApexKit account with a row in `developers` | create and publish their own workspaces inside the budget they were given |

A developer's budget is a row in the `developers` collection:

| field | meaning |
| --- | --- |
| `credits` | licence-days left. Every day a workspace is licensed for is drawn from this pool |
| `max_workspaces` | how many workspaces the developer may own at once (`0` = no limit) |
| `max_licence_days` | the longest single licence they may set (`0` = no limit) |

Creating a workspace costs its `days`; extending a licence costs the difference between what the
workspace already has and what is being asked for, so renewals are charged fairly and a refusal
costs nothing. A licence that would outlast the pool answers `402`, as does a third workspace when
`max_workspaces` is 2. Suspending a developer (`active: false`) drops them to `403` on every
workspace route while leaving their workspaces in place.

`GET /api/apps` and every `/api/apps/:uid/**` route are scoped by ownership: a developer sees only
their own, and another owner's uid answers `404` rather than `403` so a uid is not confirmed. Only
the admin may reassign an owner, change a plan or revoke.

## Accounts are ApexKit's

There is no sign-up, sign-in or password route in this script. The dashboard SPA is served by
ApexKit, so it posts credentials to ApexKit's own `/api/v1/auth/login`, keeps the JWT and sends it
back as `Authorization: Bearer`; `req.auth` is ApexKit's verified identity. Create developer
accounts in ApexKit (its Users page, or `/api/v1/auth/register` where that is enabled), then assign
the budget here with `POST /api/admin/developers`:

```bash
curl -s -X POST -H "authorization: Bearer $APEX_TOKEN" -H 'content-type: application/json' \
  -d '{"email":"dev@company.com","credits":30,"maxWorkspaces":3,"maxLicenceDays":30}' \
  https://<host>/api/v1/run/gateway/api/admin/developers
```

`GET /api/me` answers the caller's role and budget, which is what the dashboard's sidebar reads.

## The HTTP contract

Identical to v1 — the handset and the shared dashboard in [`../client`](../client) cannot tell the
two apart. Public routes carry no credentials (a handset has none); verification, expiry and
revocation are the access control.

| Route | Notes |
| :--- | :--- |
| `GET /api/health` | runtime, collections, whether a workspace key is configured |
| `POST /api/auth/login`, `/register`, `GET /auth/me`, `/auth/logout` | accounts are ApexKit users; the token is the session |
| `GET /api/workspaces`, `/api/workspaces/index.json` | catalogue for `DevWorkspaceImport.parseCatalogue` |
| `GET /api/workspaces/:slug` (or `/index.json`) | the published document, `etag` + `x-apex-version` + `x-apex-sha256` |
| `GET /api/workspaces/:slug/workspace.bin` | sealed `APXW`, `404` without a key |
| `GET /api/workspaces/:slug/share` | `{ url, qr }` for the dashboard's QR panel |
| `GET/POST /api/me/{overview,workspaces,requests,complaints}` | the signed-in user |
| `/api/apps/**` | admin token **or** an admin session |
| `/api/admin/**` | admin session only (the machine token does not open the admin UI) |

`:slug` resolves an app `uid` or its `manifest.id`, so `owner_pos` and `owner-pos` both work.

### The sealed bundle

`workspace.bin` is byte-compatible with `engine/workspace/WorkspaceCipher.kt`:

```
"APXW" | version (1) | nonce (12) | AES-256-GCM(gzip(bundle JSON))
```

`sealWorkspaceBin` gzips with fflate, encrypts with `@noble/ciphers`' `gcm` (ciphertext‖tag, the
same layout Java's `Cipher` emits) and prefixes the header. `e2e.mjs` proves the round trip by
decrypting the served bytes with `@apex/workspace-bin`, the same implementation the dev-server and
the Cloudflare worker use.

Cost is not a problem: a 40 KB bundle gzips and seals in ~25 ms inside QuickJS, against the
sandbox's 1000 ms CPU budget.

## Configuration (`$env`)

| Variable | Effect |
| :--- | :--- |
| `GATEWAY_ADMIN_TOKEN` | bearer token for `/api/apps/**`; unset disables the admin API (`503`) |
| `APEX_WORKSPACE_KEY` | default APXW key — 64 hex, 32-byte base64 or a passphrase |
| `GATEWAY_ADMIN_EMAILS` | comma-separated emails that always act as admins |
| `GATEWAY_PUBLIC_URL` | public base for share links and QR codes; defaults to `<origin>/api/v1/run/gateway` from `x-forwarded-host`/`Host`. Set it when the proxy rewrites `Host` (cloudflared does by default) — otherwise the links say `127.0.0.1`; `GET /api/health` reports `publicUrl` and `publicUrlLoopback` |
| `BASE_URL` | the address the function calls ApexKit on. ApexKit sets it to `x-forwarded-proto` + its bind address, so behind a TLS proxy it reads `https://127.0.0.1:<port>`; the scheme is replaced with `http`. Self-calls never use the public host — that round trip goes out through the proxy and answers 403. An operator-set non-loopback value is honoured |

An app's own `workspaceKey` beats `APEX_WORKSPACE_KEY`, so a key rotation needs no re-upload.

## Run it

```bash
pnpm apexkit:fetch                       # the prebuilt binary, never a Rust build
bash apps/gateway/v1/scripts/apexkit-dev.sh   # ApexKit on :8090

GATEWAY_ADMIN_TOKEN=dev-token \
APEX_WORKSPACE_KEY=$(openssl rand -hex 32) \
GATEWAY_SCRIPT_NAME=gateway-v2 \
  node apps/gateway/v2/deploy.mjs        # collections + gateway.ts

node apps/gateway/v2/check.mjs           # tsc --noEmit
node apps/gateway/v2/e2e.mjs             # its own ApexKit on :8092, 56 checks
```

Point the handset at `GATEWAY_URL=<origin>/api/v1/run/gateway/api/workspaces`. The dashboard is the
same SPA: `pnpm -C apps/gateway run dev:client` proxies `/api` to `:8090`, and every call it makes
is a v2 route.

## Before scanning a QR

`node apps/gateway/scripts/probe-workspace-bin.mjs <url> --key <build key>` fetches a served
`workspace.bin`, checks the `APXW` container, decrypts it with the APK's key and prints the
manifest and licence verdict. A dead URL, a wrong key and an expired licence all read as
"rejected" on a phone; the probe names the one that applies. See
[`docs/deployment/gateway.md`](../../../docs/deployment/gateway.md#prove-an-install-link-before-a-handset-sees-it).

## What `e2e.mjs` proves

Publish → verify → serve → decrypt, plus the parts that are easy to break:

- an unverified version answers `404` and is absent from the catalogue;
- `index.json` carries the version, the digest and an `ETag`, and `If-None-Match` answers `304`;
- `workspace.bin` decrypts with the workspace key and reports the same `ETag`;
- a slug resolves by manifest id; `share` returns an `<svg>` QR;
- multipart upload (the dashboard's path) takes `version`/`notes` fields;
- a webhook delivery is signed `sha256=<hmac>` over the exact body, logged on the app, and the
  dashboard's test button delivers a `ping` even when the endpoint subscribes to specific events;
- an expired licence answers `410`, a revoked one `403`, and both leave the catalogue;
- registration, the request workflow (approval provisions the app for the requester), complaints;
- deleting an app removes it from the catalogue **and takes its version rows with it**, so the
  same uid and version can be provisioned again;
- the CORS preflight is ApexKit's (the script never sees `OPTIONS`) and reflects the dashboard's
  origin, while our responses carry `access-control-allow-origin` and expose the digest headers.

## When sign-in says the password is wrong

`email or password is incorrect` is ApexKit's own answer, not a guess: the function forwards the
credentials to `POST {baseUrl}/api/v1/auth/login`. Two things worth knowing before hunting a typo:

- **The account may not exist.** Registration writes the row through `$db.users.create` and then
  signs in; if the second step failed (a proxy/base-URL problem, say), the dashboard showed an
  error and the account may still be there — but a registration attempted while the base URL was
  wrong could also have failed before the row was written. `409 that email is already registered`
  means it exists; a `201` means it did not.
- **The password is stored exactly as typed**, trailing space included, and an admin can replace
  it without deleting the account.

Check and repair against ApexKit directly (its default admin is `admin@apexkit.io` / `password`
until changed):

```bash
APEXKIT=https://8090-….studios.litng.ai          # or http://127.0.0.1:8090
TOKEN=$(curl -s -X POST -H 'content-type: application/json' \
  -d '{"email":"admin@apexkit.io","password":"password"}' $APEXKIT/api/v1/auth/login \
  | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')

# does the address exist, and what is its id?
curl -s -H "authorization: Bearer $TOKEN" $APEXKIT/api/v1/admin/users | python3 -m json.tool

# replace the password (verified: the old one stops working, the new one signs in)
curl -s -X PATCH -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"password":"YourNewPassw0rd!"}' $APEXKIT/api/v1/admin/users/<id>
```

If the address is absent, register it again through the dashboard. A `502 ApexKit could not verify
the sign-in` is a transport failure rather than a credential one, and
`GET /api/health` prints the `baseUrl` the function is using.

