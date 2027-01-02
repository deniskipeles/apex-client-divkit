import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The SPA client lives in client/ and builds into public/ — the directory
// Nitro serves statically for every preset (node, cloudflare_pages, static).
export default defineConfig({
  root: 'client',
  plugins: [react(), tailwindcss()],
  // Tailwind is applied through the @tailwindcss/vite plugin, so Vite's own
  // PostCSS lookup (which would pick up a config outside this root) is off.
  css: { postcss: { plugins: [] } },
  build: {
    outDir: '../public',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 3000,
  },
  // Convenience when running `vite` alone in dev: API calls go to Nitro.
  server: {
    proxy: {
      '/api': 'http://localhost:3000',
      '/schemas': 'http://localhost:3000',
    },
  },
})
