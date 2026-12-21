import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Absolute, so `vite build --config v1/vite.config.ts` from `apps/gateway` still finds the SPA.
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/**
 * The dashboard is a plain SPA: it builds into `public/` and talks to the ApexKit edge function
 * over HTTP. There is no server to build any more, so `npm run build` only produces static files.
 */
export default defineConfig({
  root: here('./client'),
  plugins: [react()],
  build: {
    outDir: here('./public'),
    emptyOutDir: true,
    target: 'es2022',
  },
  server: {
    proxy: { '/api': 'http://127.0.0.1:8090' },
  },
})
