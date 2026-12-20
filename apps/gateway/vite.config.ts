import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * The dashboard is a plain SPA: it builds into `public/` and talks to the ApexKit edge function
 * over HTTP. There is no server to build any more, so `npm run build` only produces static files.
 */
export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: {
    outDir: '../public',
    emptyOutDir: true,
    target: 'es2022',
  },
  server: {
    proxy: { '/api': 'http://127.0.0.1:8090' },
  },
})
