#!/usr/bin/env node
/**
 * Type-checks the edge function without running it.
 *
 * `tsc` cannot resolve the `https://` imports, so `globals.d.ts` declares them; everything else
 * in `gateway.ts` is checked normally. This is a syntax and type guard only — the runtime is
 * QuickJS, which transpiles the TypeScript per request and ignores the types entirely.
 */
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
// Resolve the workspace's own compiler: `npx tsc` from the repo root fetches an unrelated
// `tsc` package from npm instead of using the TypeScript in `apps/gateway/node_modules`.
const tsc = createRequire(join(here, '..', 'package.json')).resolve('typescript/bin/tsc')
const result = spawnSync(process.execPath, [tsc, '-p', join(here, 'tsconfig.json')], { stdio: 'inherit' })
process.exit(result.status ?? 1)
