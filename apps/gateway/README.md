# Apex Gateway (`@apex/gateway`)

Publishes workspace bundles to the handset, as an **ApexKit edge function**. Two generations
share one HTTP contract, one dashboard and one set of collections, so the handset cannot tell
which one answered.

| | [`v1/`](v1) | [`v2/`](v2) |
| :--- | :--- | :--- |
| Target | ApexKit `v0.1.0-beta.1`-era sandbox | ApexKit `v0.1.0-beta.3`+ (LLRT primitives) |
| Ships as | `edge/dist/gateway.mjs`, esbuild-inlined | `gateway.ts` — ApexKit transpiles it |
| Routing | hand-written `if`/`segments` router | Hono from `https://esm.sh/hono` |
| Crypto | hand-rolled SHA-256, `$wasm` AES cipher | `node:crypto` + `@noble/ciphers` |
| gzip | `$zip`'s deflate + a hand-written gzip header | `fflate` |
| Dashboard | [`client/`](client) — the one Vite SPA | the same bundle; the API is identical |
| Tests | 50 vitest unit tests + a stubbed smoke test | 56 real-stack checks in `v2/e2e.mjs` |

`v2` is the target for new work; `v1` stays until every deployment runs the newer binary.

A workspace is authored as plain JSON (`workspace.json` + `card.json` + `tools/*` +
`collections/*`, exactly what `apps/dev-server` produces). The gateway stores that JSON, lets an
operator **verify** a version, and only then serves it — as `index.json` for the dev channel and
as an `APXW` `workspace.bin` for the prod channel.

There is no server to deploy. The gateway is one script that runs **inside ApexKit's QuickJS
sandbox**, so ApexKit is not a database behind a Node process — it is the whole runtime: it stores
the catalogue, holds the uploaded documents, mints the accounts and executes the script at
`<origin>/api/v1/run/gateway/<path>`.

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

## Commands

Every script lives in `apps/gateway/package.json`; `v1:*` targets the legacy function, and the
plain names (`dev`, `build`, `test`, `deploy`, `e2e`) are aliases for v1 so existing pipelines keep
working. The dashboard is neither generation's: `client/` is the source and `build:client` writes
`dist/client`, which `v1:build` and `v2:build` both use.

```bash
pnpm apexkit:fetch                 # prebuilt ApexKit binary -> artifacts/apexkit/apexkit
pnpm apexkit:dev                   # ApexKit on :8090, data in apps/gateway/.data (gitignored)

pnpm -C apps/gateway run dev        # ApexKit + deploy v2 + dashboard on :3100 (HMR)
pnpm -C apps/gateway run dev:v1     # the same loop against the v1 function
pnpm -C apps/gateway run preview    # build the SPA, then serve dist/client on :3100
pnpm -C apps/gateway run v1:test    # 50 vitest tests
pnpm -C apps/gateway run v1:e2e     # HTTP flow against a deployed v1

pnpm -C apps/gateway run build:client # the shared SPA -> apps/gateway/dist/client
pnpm -C apps/gateway run v2:build    # the shared SPA + tsc --noEmit over gateway.ts
pnpm -C apps/gateway run v2:check    # tsc --noEmit over gateway.ts
pnpm -C apps/gateway run v2:deploy  # collections + gateway.ts (GATEWAY_SCRIPT_NAME selects the name)
pnpm -C apps/gateway run v2:e2e     # starts its own ApexKit, 56 checks, decrypts workspace.bin
```

## Preview the dashboard

Three ways to look at it, in the order you usually want them:

```bash
# 1. HMR against a live function — the editing loop
pnpm -C apps/gateway run dev          # v2; `dev:v1` for the legacy function
#    ApexKit :8090 -> script deployed -> Vite :3100, `/api` proxied to ApexKit

# 2. The production bundle, still proxied — the "does the build work" loop
pnpm -C apps/gateway run preview      # vite build + vite preview on :3100

# 3. Just the server, when ApexKit is already running and the script deployed
pnpm -C apps/gateway run dev:client   # vite only; needs APEXKIT_URL (default :8090)
```

`vite.config.ts` owns both servers: `root` is `client/`, the port is `$PORT` (default `3100`) with
`strictPort`, and both proxy `/api` to `APEXKIT_URL` (default `http://127.0.0.1:8090`) with
`changeOrigin`, so the function derives its `baseUrl` from ApexKit rather than from `localhost`.

Both servers bind `0.0.0.0` and trust any host (`host: true`, `allowedHosts: true`). That is what
makes the dashboard reachable from outside a container or workspace: the platform proxy connects
over the container's address rather than loopback and forwards its own hostname, and Vite otherwise
answers `Blocked request. This host "…" is not allowed` (403) — which surfaces upstream as
"nothing answered on the app's port".
The dashboard always calls `/api/v1/run/<script>` relative to its own origin, so no build-time URL
is baked in: the same `dist/client` works behind ApexKit, behind `vite`, and behind
`vite preview`. Point `VITE_APEX_EDGE_URL` at a different mount if the script is deployed under
another name.

Editing a component reloads the page. Editing `gateway.ts` needs a redeploy
(`pnpm -C apps/gateway run v2:deploy`); ApexKit transpiles the TypeScript per request, so there is
no watcher and no build for the function itself.

Deployment for a real host — Render, a VM, a container — is
[`docs/deployment/gateway.md`](../../docs/deployment/gateway.md).
