import { defineNitroConfig } from 'nitropack'
import { resolve } from 'node:path'

// The gateway is a plain Nitro app: `/api/**` runs on the server and the React dashboard
// (built by Vite into ./public) is served statically from the same origin.
export default defineNitroConfig({
  srcDir: 'server',
  publicAssets: [{ dir: resolve('public'), baseURL: '/', maxAge: 0 }],
  compatibilityDate: '2025-07-15',
  routeRules: {
    '/api/workspaces/**': { cors: true },
  },
})
