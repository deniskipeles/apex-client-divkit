import { useState } from 'react'
import { apiUrl, session, type Api, type AppDetail, type SchemaRecord, type WebhookEndpoint } from '../api'

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  return `${(bytes / 1024 ** exponent).toFixed(exponent === 0 ? 0 : 1)} ${units[exponent]}`
}

export function shortSha(sha: string): string {
  return sha ? sha.slice(0, 12) : ''
}

export function when(iso: string | null): string {
  if (!iso) return '—'
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString()
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export function UrlRow({ label, path }: { label: string; path: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="url-row">
      <span className="url-label">{label}</span>
      <code>{path}</code>
      <button
        className="ghost"
        onClick={async () => {
          setCopied(await copyText(`${window.location.origin}${path}`))
          setTimeout(() => setCopied(false), 1200)
        }}
      >
        {copied ? 'copied' : 'copy'}
      </button>
    </div>
  )
}

export function UploadCard({
  api,
  app,
  onDone,
  onError,
}: {
  api: Api
  app: AppDetail
  onDone: (message: string) => void
  onError: (message: string) => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [version, setVersion] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)

  const pick = async (picked: File | null) => {
    setFile(picked)
    if (!picked || version) return
    try {
      const parsed = JSON.parse(await picked.text())
      const manifestVersion = parsed?.manifest?.version
      const metaVersion = parsed?.meta?.version
      const derived =
        (typeof manifestVersion === 'string' && manifestVersion) ||
        (typeof parsed?.version === 'string' && parsed.version) ||
        (metaVersion && typeof metaVersion.major === 'number'
          ? `${metaVersion.major}.${metaVersion.minor ?? 0}.${metaVersion.patch ?? 0}`
          : '')
      if (derived) setVersion(derived)
    } catch {
      /* the server reports invalid JSON with a precise message */
    }
  }

  return (
    <section className="card">
      <header>
        <h2>Upload a plain JSON bundle</h2>
        <p>Stored as-is; sealed into `workspace.bin` only after a version is verified.</p>
      </header>
      <div className="row">
        <input
          type="file"
          accept="application/json,.json"
          onChange={(event) => void pick(event.target.files?.[0] ?? null)}
        />
        <input
          placeholder="version (e.g. 1.4.0)"
          value={version}
          onChange={(event) => setVersion(event.target.value)}
        />
        <input
          placeholder="notes (optional)"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
        <button
          className="primary"
          disabled={!file || !version || busy}
          onClick={async () => {
            if (!file) return
            setBusy(true)
            try {
              const schema = await api.upload(app.app.uid, file, version, notes)
              setFile(null)
              setVersion('')
              setNotes('')
              onDone(`uploaded ${schema.version} (${formatBytes(schema.size)}) — verify it to publish`)
            } catch (cause) {
              onError(cause instanceof Error ? cause.message : String(cause))
            } finally {
              setBusy(false)
            }
          }}
        >
          {busy ? 'uploading…' : 'upload'}
        </button>
      </div>
    </section>
  )
}

export function VersionsTable({
  api,
  app,
  onDone,
  onError,
}: {
  api: Api
  app: AppDetail
  onDone: (message: string) => void
  onError: (message: string) => void
}) {
  const act = async (run: () => Promise<unknown>, message: string) => {
    try {
      await run()
      onDone(message)
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  return (
    <section className="card">
      <header>
        <h2>Versions</h2>
        <p>Only the verified version is served as `index.json` and `workspace.bin`.</p>
      </header>
      {app.schemas.length === 0 ? (
        <p className="muted">No versions uploaded yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>version</th>
              <th>status</th>
              <th>size</th>
              <th>sha256</th>
              <th>uploaded</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {app.schemas.map((schema) => (
              <VersionRow
                key={schema.id}
                schema={schema}
                published={app.app.version === schema.version && app.app.verified}
                onVerify={() =>
                  act(() => api.verify(app.app.uid, schema.id), `${schema.version} verified and published`)
                }
                onReject={() =>
                  act(() => api.reject(app.app.uid, schema.id, 'rejected from dashboard'), `${schema.version} rejected`)
                }
                onDelete={() => act(() => api.deleteSchema(app.app.uid, schema.id), `${schema.version} deleted`)}
                onError={onError}
              />
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

function VersionRow({
  schema,
  published,
  onVerify,
  onReject,
  onDelete,
  onError,
}: {
  schema: SchemaRecord
  published: boolean
  onVerify: () => void
  onReject: () => void
  onDelete: () => void
  onError: (message: string) => void
}) {
  return (
    <tr>
      <td>
        <strong>{schema.version}</strong>
        {published && <span className="badge ok">published</span>}
      </td>
      <td>
        <span className={`badge ${schema.verified ? 'ok' : 'pending'}`}>
          {schema.verified ? 'verified' : 'pending'}
        </span>
      </td>
      <td>{formatBytes(schema.size)}</td>
      <td>
        <code title={schema.sha256}>{shortSha(schema.sha256)}</code>
      </td>
      <td>{when(schema.uploadedAt)}</td>
      <td className="actions">
        <a
          className="ghost"
          href={apiUrl(`/api/apps/${encodeURIComponent(schema.appId)}/schemas/${encodeURIComponent(schema.id)}/download`)}
          onClick={async (event) => {
            event.preventDefault()
            const response = await fetch(event.currentTarget.href, {
              headers: { authorization: `Bearer ${session.token()}` },
            })
            if (!response.ok) {
              onError(`${response.status} ${response.statusText}`)
              return
            }
            const blob = await response.blob()
            const link = document.createElement('a')
            link.href = URL.createObjectURL(blob)
            link.download = `${schema.name}.json`
            link.click()
            URL.revokeObjectURL(link.href)
          }}
        >
          download
        </a>
        {!published && (
          <button className="ghost" onClick={onVerify}>
            verify
          </button>
        )}
        {schema.verified && (
          <button className="ghost" onClick={onReject}>
            reject
          </button>
        )}
        {!published && (
          <button className="ghost danger" onClick={onDelete}>
            delete
          </button>
        )}
      </td>
    </tr>
  )
}

export function WebhooksPanel({
  api,
  app,
  events,
  onDone,
  onError,
}: {
  api: Api
  app: AppDetail
  events: readonly string[]
  onDone: (message: string) => void
  onError: (message: string) => void
}) {
  const [url, setUrl] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [revealed, setRevealed] = useState<string | null>(null)

  const toggle = (event: string) =>
    setSelected((current) =>
      current.includes(event) ? current.filter((entry) => entry !== event) : [...current, event],
    )

  return (
    <section className="card">
      <header>
        <h2>Webhooks</h2>
        <p>
          Signed with <code>x-apex-signature: sha256=…</code> over the raw body. Retries three times on
          failure; the last 25 deliveries are kept.
        </p>
      </header>

      {app.webhooks.length === 0 ? (
        <p className="muted">No endpoints yet.</p>
      ) : (
        <ul className="hooks">
          {app.webhooks.map((hook) => (
            <HookRow
              key={hook.id}
              hook={hook}
              revealed={revealed === hook.id}
              onReveal={() => setRevealed(revealed === hook.id ? null : hook.id)}
              onTest={async () => {
                try {
                  const { deliveries } = await api.testWebhook(app.app.uid, hook.id)
                  const delivery = deliveries[0]
                  onDone(delivery?.ok ? 'ping delivered' : `ping failed: ${delivery?.error ?? 'unknown'}`)
                } catch (cause) {
                  onError(cause instanceof Error ? cause.message : String(cause))
                }
              }}
              onDelete={async () => {
                try {
                  await api.removeWebhook(app.app.uid, hook.id)
                  onDone('endpoint removed')
                } catch (cause) {
                  onError(cause instanceof Error ? cause.message : String(cause))
                }
              }}
            />
          ))}
        </ul>
      )}

      <div className="row">
        <input
          placeholder="https://example.com/hooks/apex"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
        <div className="events">
          {events.map((event) => (
            <label key={event} className="check">
              <input type="checkbox" checked={selected.includes(event)} onChange={() => toggle(event)} />
              {event}
            </label>
          ))}
        </div>
        <button
          className="primary"
          disabled={!url || busy}
          onClick={async () => {
            setBusy(true)
            try {
              const hook = await api.addWebhook(app.app.uid, { url, events: selected })
              setUrl('')
              setSelected([])
              setRevealed(hook.id)
              onDone('endpoint added — copy its signing secret now')
            } catch (cause) {
              onError(cause instanceof Error ? cause.message : String(cause))
            } finally {
              setBusy(false)
            }
          }}
        >
          add endpoint
        </button>
      </div>

      {app.deliveries.length > 0 && (
        <table className="deliveries">
          <thead>
            <tr>
              <th>event</th>
              <th>result</th>
              <th>url</th>
              <th>at</th>
            </tr>
          </thead>
          <tbody>
            {app.deliveries.map((delivery) => (
              <tr key={delivery.id}>
                <td>
                  <code>{delivery.event}</code>
                </td>
                <td>
                  <span className={`badge ${delivery.ok ? 'ok' : 'fail'}`}>
                    {delivery.ok ? `HTTP ${delivery.status}` : (delivery.error ?? 'failed')}
                  </span>
                </td>
                <td className="truncate">{delivery.url}</td>
                <td>{when(delivery.at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

function HookRow({
  hook,
  revealed,
  onReveal,
  onTest,
  onDelete,
}: {
  hook: WebhookEndpoint
  revealed: boolean
  onReveal: () => void
  onTest: () => void
  onDelete: () => void
}) {
  return (
    <li>
      <div className="hook-main">
        <code>{hook.url}</code>
        <span className="muted">{hook.events.join(', ') || 'all events'}</span>
      </div>
      <div className="hook-secret">
        <code>{revealed ? hook.secret : `${hook.secret.slice(0, 10)}…`}</code>
        <button className="ghost" onClick={onReveal}>
          {revealed ? 'hide' : 'reveal'}
        </button>
        <button className="ghost" onClick={onTest}>
          test
        </button>
        <button className="ghost danger" onClick={onDelete}>
          remove
        </button>
      </div>
    </li>
  )
}
