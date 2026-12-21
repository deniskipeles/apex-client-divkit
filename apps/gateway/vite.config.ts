import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Absolute, so `vite build --config vite.config.ts` from anywhere still finds the SPA.
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/**
 * The dashboard both generations serve. `client/` is the only source, it builds into
 * `dist/client`, and it talks to the edge function over HTTP — so v1 and v2 share one artefact
 * instead of one copy each.
 *
 * The API base defaults to `/api/v1/run/gateway`, the mount both generations answer on, so the
 * same bundle works whether the deployed script is `v1/edge/dist/gateway.mjs` or `v2/gateway.ts`.
 * `VITE_APEX_EDGE_URL` overrides it for a script deployed under a different name.
 */
// The dashboard calls `/api/v1/run/<script>` relative to its own origin, so the dev and preview
// servers forward `/api` to a local ApexKit. `changeOrigin` makes the function derive its own
// `baseUrl` from ApexKit rather than from `localhost:3100`, which is what a handset needs.
const apexkit = (process.env.APEXKIT_URL ?? 'http://127.0.0.1:8090').replace(/\/+$/, '')
const proxy = { '/api': { target: apexkit, changeOrigin: true } }
const port = Number(process.env.PORT ?? 3100)

export default defineConfig({
  root: here('./client'),
  plugins: [react(), tailwindcss()],
  build: {
    outDir: here('./dist/client'),
    emptyOutDir: true,
    target: 'es2022',
  },
  // `vite` (dev, HMR) and `vite preview` (the built bundle) both serve the dashboard on :3100.
  //
  // `host` and `allowedHosts` are what make it reachable from outside the container: a workspace
  // proxy connects over the container's address (not loopback) and forwards its own hostname, and
  // Vite answers `Blocked request. This host ... is not allowed` unless that host is trusted.
  // `strictPort` fails loudly instead of moving to :3101, where nothing is looking for the app.
  server: { host: true, port, strictPort: true, allowedHosts: true, proxy },
  preview: { host: true, port, strictPort: true, allowedHosts: true, proxy },
})
