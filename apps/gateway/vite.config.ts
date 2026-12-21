import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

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
export default defineConfig({
  root: here('./client'),
  plugins: [react()],
  build: {
    outDir: here('./dist/client'),
    emptyOutDir: true,
    target: 'es2022',
  },
  server: {
    proxy: { '/api': 'http://127.0.0.1:8090' },
  },
})
