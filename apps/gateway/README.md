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

pnpm -C apps/gateway run v1:dev    # ApexKit + deploy v1 + dashboard on :3100
pnpm -C apps/gateway run v1:test    # 50 vitest tests
pnpm -C apps/gateway run v1:e2e     # HTTP flow against a deployed v1

pnpm -C apps/gateway run build:client # the shared SPA -> apps/gateway/dist/client
pnpm -C apps/gateway run v2:build    # the shared SPA + tsc --noEmit over gateway.ts
pnpm -C apps/gateway run v2:check    # tsc --noEmit over gateway.ts
pnpm -C apps/gateway run v2:deploy  # collections + gateway.ts (GATEWAY_SCRIPT_NAME selects the name)
pnpm -C apps/gateway run v2:e2e     # starts its own ApexKit, 56 checks, decrypts workspace.bin
```

Deployment for a real host — Render, a VM, a container — is
[`docs/deployment/gateway.md`](../../docs/deployment/gateway.md).
