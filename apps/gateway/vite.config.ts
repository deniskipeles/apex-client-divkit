import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Dashboard sources live in client/ and build into public/, which Nitro serves statically.
export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: {
    outDir: '../public',
    emptyOutDir: true,
    target: 'es2022',
  },
  server: {
    proxy: { '/api': 'http://localhost:3100' },
  },
})
