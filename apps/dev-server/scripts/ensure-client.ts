// ---------------------------------------------------------------------------
// Dev-boot guard: make sure the SPA client and the generated workspace
// snapshots exist before `nitro dev` starts serving. `public/` is build output
// (gitignored), so this rebuilds it after a fresh checkout and is a no-op
// afterwards.
// ---------------------------------------------------------------------------
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function run(cmd: string, args: string[]): void {
  const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: root, shell: process.platform === 'win32' })
  if (r.status !== 0) process.exit(r.status ?? 1)
}

const needClient = !existsSync(join(root, 'public', 'index.html'))
const needWorkspaces = !existsSync(join(root, 'public', 'workspaces', 'index.json'))

if (needClient) {
  console.log('[ensure-client] public/index.html missing — building SPA client…')
  run('vite', ['build'])
}
if (needWorkspaces) {
  console.log('[ensure-client] workspace snapshots missing — generating…')
  run(process.execPath, ['scripts/build-workspaces.ts'])
}
console.log('[ensure-client] ok')
