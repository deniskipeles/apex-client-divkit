import { defineNitroConfig } from 'nitropack'
import { resolve } from 'node:path'

// ---------------------------------------------------------------------------
// Nitro config — one codebase, many targets:
//
//   bun run dev            → nitro dev            (node-server, port 3000)
//   bun run build          → nitro build          (.output/server + public)
//   NITRO_PRESET=cloudflare_pages bun run build   (Cloudflare Pages)
//   NITRO_PRESET=static bun run build             (.output/public — drop into
//                                                  Tauri, nginx, any static host)
//
// The SPA client (built by Vite into ./public) is served statically by every
// preset; the /api/workspaces/* routes run live on node/workers and the two the
// static build needs are prerendered to plain files.
// ---------------------------------------------------------------------------
export default defineNitroConfig({
  srcDir: 'server',
  // Vite writes the SPA here; declared explicitly because the auto-scan only
  // looks for a `public/` folder *inside* srcDir (server/public).
  publicAssets: [{ dir: resolve('public'), baseURL: '/', maxAge: 0 }],
  preset: (process.env.NITRO_PRESET || undefined) as never,
  compatibilityDate: '2025-07-15',
  prerender: {
    crawlLinks: false,
    autoSubfolderIndex: false,
    failOnError: false,
    // NOTE: /api/workspaces (the collection) is intentionally NOT prerendered —
    // a file named `api/workspaces` would collide with the `api/workspaces/`
    // directory of the per-bundle routes. The SPA falls back to the generated
    // snapshot ./workspaces/index.json in static builds.
    routes: ['/api/health', '/api/workspaces/motorbike', '/api/workspaces/owner-pos', '/api/workspaces/customer-pos'],
  },
})
