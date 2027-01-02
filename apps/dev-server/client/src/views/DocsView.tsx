import { Panel, Chip } from '../components/ui'

// ---------------------------------------------------------------------------
// DocsView — how this server works: what it serves, how a card is previewed and
// where a workspace's data is authored. The gallery is the only surface; there
// is no separate schema playground.
// ---------------------------------------------------------------------------

const ROUTES = [
  {
    method: 'GET',
    path: '/api/workspaces',
    detail: 'The picker catalogue — one entry per bundle in workspaces/**, built per request.',
  },
  {
    method: 'GET',
    path: '/api/workspaces/<slug>/index.json',
    detail: 'The dev handset installs this: workspace.json + card.json + tools/*.json + collections.',
  },
  {
    method: 'GET',
    path: '/api/workspaces/<slug>/workspace.bin',
    detail: 'The sealed APXW container a prod handset pulls. 404 without a workspace key.',
  },
  {
    method: 'GET',
    path: '/api/workspaces/<slug>/share',
    detail: 'Both install links (plaintext and sealed) plus the QR each one encodes.',
  },
  {
    method: 'GET',
    path: '/api/tools',
    detail: 'The server-mode tool inventory the toolbar’s LOCAL | SERVER switch reads.',
  },
  {
    method: 'POST',
    path: '/api/tools/invoke',
    detail: 'Server-mode tool execution: { tool, operation, payload, context }.',
  },
  {
    method: 'GET',
    path: '/api/health',
    detail: 'Runtime, preset and the card builder version.',
  },
]

const SNIPPET_AUTHOR = `// workspaces/<slug>/index.ts — the bundle's entry point
export default defineWorkspace({
  manifest: { id: 'my_pos', title: 'My POS', version: { major: 1, minor: 0, patch: 0 } },
  cards: { order: ['home', 'sales'], files: { home: homeCard, sales: salesCard } },
  collections: { files: { orders: ordersCollection } },
})

// cards are DivKit documents built with @divkitframework/jsonbuilder —
// the kit re-exports the constructors, so a card is code, never pasted JSON.`

const SNIPPET_PREVIEW = `pnpm dev:dev-server                     # Nitro on :3000, bundles built per request
# launcher → dev tools → Browse, or in-tenant ⋮ → Update workspace

# headless: the card at the viewport, no chrome
/#/workspace?ws=chama-ledger&card=chama_ledger&bare=1`

export function DocsView() {
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-5 px-4 pb-12 pt-5 sm:px-6">
      <div className="fade-up">
        <h1 className="text-xl font-bold text-white">One server, every workspace</h1>
        <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-ink-dim">
          This is the authoring server behind the terminal: a <strong className="text-ink">Nitro</strong>{' '}
          app plus a <strong className="text-ink">Vite-built SPA</strong> that draws a workspace bundle
          exactly the way the handset does. Every card in the gallery is the JSON the device renders —
          there is no second, schema-only renderer, so the preview cannot disagree with the phone.
        </p>
      </div>

      <Panel title="What it serves">
        <ul className="flex flex-col gap-2">
          {ROUTES.map((r) => (
            <li key={r.path} className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
              <span className="w-11 shrink-0 font-mono text-[10.5px] font-bold text-emerald-300">
                {r.method}
              </span>
              <code className="shrink-0 font-mono text-[11px] text-ink">{r.path}</code>
              <span className="text-[11.5px] leading-relaxed text-ink-faint">{r.detail}</span>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="Author a workspace" action={<Chip tone="emerald">TypeScript</Chip>}>
        <p className="mb-3 text-[12.5px] leading-relaxed text-ink-dim">
          A bundle is data: <code className="rounded bg-black/40 px-1 py-0.5 font-mono text-[10.5px] text-emerald-300">workspace.json</code>,{' '}
          <code className="rounded bg-black/40 px-1 py-0.5 font-mono text-[10.5px] text-emerald-300">card.json</code>, a tool catalogue and
          one JSON per collection. Author it in{' '}
          <code className="rounded bg-black/40 px-1 py-0.5 font-mono text-[10.5px] text-emerald-300">workspaces/**</code>{' '}
          and run <code className="font-mono text-[10.5px]">pnpm workspaces:build</code>; the APK’s demo
          resources are derived from that one copy.
        </p>
        <pre className="json-view overflow-x-auto whitespace-pre rounded-xl border border-panel-line bg-black/45 p-3.5">
          {SNIPPET_AUTHOR}
        </pre>
      </Panel>

      <Panel title="Preview it" action={<Chip tone="sky">device parity</Chip>}>
        <p className="mb-3 text-[12.5px] leading-relaxed text-ink-dim">
          The canvas runs the workspace’s real actions: <code className="font-mono text-[10.5px]">local-db://</code> against an
          in-memory mirror of the SQLite engine, <code className="font-mono text-[10.5px]">tools://</code> either in the browser or on the
          server. <code className="font-mono text-[10.5px]">bare=1</code> drops the frame and the inspector so a headless screenshot is
          the card alone — that is how the iOS ⇄ Android frame comparison captures both sides.
        </p>
        <pre className="json-view overflow-x-auto whitespace-pre rounded-xl border border-panel-line bg-black/45 p-3.5">
          {SNIPPET_PREVIEW}
        </pre>
      </Panel>

      <Panel title="Architecture map">
        <div className="grid gap-3 text-[12px] leading-relaxed text-ink-dim sm:grid-cols-2">
          <div className="rounded-xl border border-panel-line bg-black/25 p-3.5">
            <h3 className="mb-1.5 text-[12.5px] font-bold text-ink">server/ — Nitro</h3>
            <ul className="flex flex-col gap-1.5">
              <li><code className="font-mono text-[10.5px] text-emerald-300">routes/api/workspaces/</code> — catalogue, bundle, bin, share</li>
              <li><code className="font-mono text-[10.5px] text-emerald-300">routes/api/tools/</code> — server-mode execution</li>
              <li><code className="font-mono text-[10.5px] text-emerald-300">utils/workspaceGateway.ts</code> — slug → bundle</li>
              <li><code className="font-mono text-[10.5px] text-emerald-300">utils/workspaceBin.ts</code> — APXW sealing</li>
            </ul>
          </div>
          <div className="rounded-xl border border-panel-line bg-black/25 p-3.5">
            <h3 className="mb-1.5 text-[12.5px] font-bold text-ink">client/ — Vite SPA</h3>
            <ul className="flex flex-col gap-1.5">
              <li><code className="font-mono text-[10.5px] text-emerald-300">workspace/</code> — canvas, local-db mirror, tool runtime</li>
              <li><code className="font-mono text-[10.5px] text-emerald-300">android/</code> — the Compose-semantics renderer</li>
              <li><code className="font-mono text-[10.5px] text-emerald-300">simulator/</code> — device frames + fit scaling</li>
              <li><code className="font-mono text-[10.5px] text-emerald-300">views/</code> — Workspace, Docs (hash router)</li>
            </ul>
          </div>
        </div>
      </Panel>
    </div>
  )
}
