import { useState } from 'react'
import { Download, Eye, ShieldCheck, ShieldX, Trash2 } from 'lucide-react'
import { apiUrl, session, type Api, type AppDetail, type SchemaRecord, type WebhookEndpoint } from '../api'
import { Badge, Button, Card, Field, Modal, TextArea, TextInput } from './ui'
import { BundleInspectorModal } from './BundleUploadModal'
import { BundleStructureModal } from './BundleStructureModal'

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
  const [inspecting, setInspecting] = useState<SchemaRecord | null>(null)
  const [verifying, setVerifying] = useState<SchemaRecord | null>(null)
  const [rejecting, setRejecting] = useState<SchemaRecord | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)

  const act = async (run: () => Promise<unknown>, message: string) => {
    try {
      await run()
      onDone(message)
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const download = async (schema: SchemaRecord) => {
    try {
      const response = await fetch(
        apiUrl(`/api/apps/${encodeURIComponent(schema.appId)}/schemas/${encodeURIComponent(schema.id)}/download`),
        { headers: { authorization: `Bearer ${session.token()}` } },
      )
      if (!response.ok) {
        onError(`${response.status} ${response.statusText}`)
        return
      }
      const blob = await response.blob()
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = `${schema.name || schema.version}.json`
      link.click()
      URL.revokeObjectURL(link.href)
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  return (
    <Card
      title="Versions"
      subtitle="Only the verified version is served as `index.json` and `workspace.bin`."
      actions={<Badge tone="muted">{app.schemas.length}</Badge>}
    >
      {app.schemas.length === 0 ? (
        <p className="py-4 text-center text-xs text-slate-400">No versions uploaded yet.</p>
      ) : (
        <>
          {/* A table cannot be read on a phone, so the rows become cards below `md`. */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="pb-2 pr-3 font-medium">version</th>
                  <th className="pb-2 pr-3 font-medium">status</th>
                  <th className="pb-2 pr-3 font-medium">size</th>
                  <th className="pb-2 pr-3 font-medium">sha256</th>
                  <th className="pb-2 pr-3 font-medium">uploaded</th>
                  <th className="pb-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {app.schemas.map((schema) => {
                  const published = app.app.version === schema.version && app.app.verified
                  return (
                    <tr key={schema.id} className="align-middle">
                      <td className="py-2.5 pr-3">
                        <span className="font-medium text-slate-100">v{schema.version}</span>
                        {published && (
                          <span className="ml-2">
                            <Badge tone="ok">published</Badge>
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge tone={schema.verified ? 'ok' : 'warn'}>
                          {schema.verified ? 'verified' : 'pending'}
                        </Badge>
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums text-slate-300">{formatBytes(schema.size)}</td>
                      <td className="py-2.5 pr-3">
                        <code className="font-mono text-[11px] text-slate-400" title={schema.sha256}>
                          {shortSha(schema.sha256)}
                        </code>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-400">{when(schema.uploadedAt)}</td>
                      <td className="py-2.5">
                        <VersionActions
                          schema={schema}
                          published={published}
                          onInspect={() => setInspecting(schema)}
                          onStructure={() => setVerifying(schema)}
                          onDownload={() => void download(schema)}
                          onVerify={() =>
                            act(() => api.verify(app.app.uid, schema.id), `v${schema.version} verified and published`)
                          }
                          onReject={() => {
                            setRejecting(schema)
                            setReason('')
                          }}
                          onDelete={() =>
                            act(() => api.deleteSchema(app.app.uid, schema.id), `v${schema.version} deleted`)
                          }
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <ul className="space-y-2 md:hidden">
            {app.schemas.map((schema) => {
              const published = app.app.version === schema.version && app.app.verified
              return (
                <li key={schema.id} className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-100">v{schema.version}</span>
                    <span className="flex items-center gap-1.5">
                      {published && <Badge tone="ok">published</Badge>}
                      <Badge tone={schema.verified ? 'ok' : 'warn'}>
                        {schema.verified ? 'verified' : 'pending'}
                      </Badge>
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-slate-500">
                    {formatBytes(schema.size)} · {shortSha(schema.sha256)} · {when(schema.uploadedAt)}
                  </p>
                  <div className="mt-2">
                    <VersionActions
                      schema={schema}
                      published={published}
                      onInspect={() => setInspecting(schema)}
                      onStructure={() => setVerifying(schema)}
                      onDownload={() => void download(schema)}
                      onVerify={() =>
                        act(() => api.verify(app.app.uid, schema.id), `v${schema.version} verified and published`)
                      }
                      onReject={() => {
                        setRejecting(schema)
                        setReason('')
                      }}
                      onDelete={() => act(() => api.deleteSchema(app.app.uid, schema.id), `v${schema.version} deleted`)}
                    />
                  </div>
                </li>
              )
            })}
          </ul>
        </>
      )}

      <BundleStructureModal
        open={Boolean(verifying)}
        api={api}
        uid={app.app.uid}
        schema={verifying}
        canPublish
        onClose={() => setVerifying(null)}
        onPublish={async (schema) => {
          await api.verify(app.app.uid, schema.id)
          onDone(`v${schema.version} verified and published`)
        }}
        onError={onError}
      />

      <BundleInspectorModal
        open={Boolean(inspecting)}
        api={api}
        uid={app.app.uid}
        schema={inspecting}
        onClose={() => setInspecting(null)}
        onError={onError}
      />

      <Modal
        open={Boolean(rejecting)}
        title={rejecting ? `Reject v${rejecting.version}` : 'Reject version'}
        subtitle="Rejecting the published version unpublishes the workspace."
        onClose={() => setRejecting(null)}
        footer={
          <>
            <Button onClick={() => setRejecting(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={async () => {
                if (!rejecting) return
                setBusy(true)
                try {
                  await api.reject(app.app.uid, rejecting.id, reason.trim() || 'rejected from dashboard')
                  onDone(`v${rejecting.version} rejected`)
                  setRejecting(null)
                } catch (cause) {
                  onError(cause instanceof Error ? cause.message : String(cause))
                } finally {
                  setBusy(false)
                }
              }}
            >
              {busy ? 'working…' : 'Reject version'}
            </Button>
          </>
        }
      >
        <Field label="Reason" hint="shown to the developer who uploaded it">
          <TextArea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="why is it rejected?" />
        </Field>
      </Modal>
    </Card>
  )
}

function VersionActions({
  schema,
  published,
  onInspect,
  onStructure,
  onDownload,
  onVerify,
  onReject,
  onDelete,
}: {
  schema: SchemaRecord
  published: boolean
  onInspect: () => void
  onStructure: () => void
  onDownload: () => void
  onVerify: () => void
  onReject: () => void
  onDelete: () => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button size="sm" variant="ghost" onClick={onInspect} aria-label={`inspect ${schema.version}`}>
        <Eye size={13} /> inspect
      </Button>
      <Button
        size="sm"
        variant="ghost"
        onClick={onStructure}
        aria-label={`verify the structure of ${schema.version}`}
      >
        <ShieldCheck size={13} /> structure
      </Button>
      <Button size="sm" variant="ghost" onClick={onDownload} aria-label={`download ${schema.version}`}>
        <Download size={13} /> download
      </Button>
      {!published && (
        <Button size="sm" variant="ghost" onClick={onVerify} aria-label={`verify ${schema.version}`}>
          <ShieldCheck size={13} /> verify
        </Button>
      )}
      {schema.verified && (
        <Button size="sm" variant="ghost" onClick={onReject} aria-label={`reject ${schema.version}`}>
          <ShieldX size={13} /> reject
        </Button>
      )}
      {!published && (
        <Button size="sm" variant="ghost" className="text-rose-300" onClick={onDelete} aria-label={`delete ${schema.version}`}>
          <Trash2 size={13} /> delete
        </Button>
      )}
    </div>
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
    <Card
      title="Webhooks"
      subtitle="Signed with x-apex-signature: sha256=… over the raw body. Three attempts; the last 25 deliveries are kept."
    >
      {app.webhooks.length === 0 ? (
        <p className="py-2 text-xs text-slate-400">No endpoints yet.</p>
      ) : (
        <ul className="space-y-2">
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

      <div className="mt-4 space-y-2.5 rounded-xl border border-slate-800/70 bg-slate-900/40 p-3">
        <Field label="Endpoint URL">
          <TextInput
            placeholder="https://example.com/hooks/apex"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        </Field>
        <div className="flex flex-wrap gap-x-3 gap-y-1.5">
          {events.map((event) => (
            <label key={event} className="flex items-center gap-1.5 text-[11px] text-slate-300">
              <input
                type="checkbox"
                checked={selected.includes(event)}
                onChange={() => toggle(event)}
                className="size-3.5 accent-violet-500"
              />
              <code className="font-mono">{event}</code>
            </label>
          ))}
        </div>
        <Button
          variant="primary"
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
          {busy ? 'adding…' : 'Add endpoint'}
        </Button>
      </div>

      {app.deliveries.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            recent deliveries
          </h3>
          <ul className="space-y-1">
            {app.deliveries.map((delivery) => (
              <li
                key={delivery.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/60 bg-slate-900/40 px-2.5 py-1.5 text-[11px]"
              >
                <code className="truncate font-mono text-slate-300">{delivery.event}</code>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="max-w-40 truncate text-slate-500">{delivery.url}</span>
                  <Badge tone={delivery.ok ? 'ok' : 'fail'}>
                    {delivery.ok ? `HTTP ${delivery.status}` : (delivery.error ?? 'failed')}
                  </Badge>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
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
    <li className="rounded-xl border border-slate-800/70 bg-slate-900/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-200">{hook.url}</code>
        <Badge tone={hook.active ? 'ok' : 'muted'}>{hook.active ? 'active' : 'paused'}</Badge>
      </div>
      <p className="mt-1 text-[11px] text-slate-500">{hook.events.join(', ') || 'all events'}</p>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <code className="rounded-md bg-ink-950/70 px-1.5 py-0.5 font-mono text-[11px] text-slate-400">
          {revealed ? hook.secret : `${hook.secret.slice(0, 10)}…`}
        </code>
        <Button size="sm" variant="ghost" onClick={onReveal}>
          {revealed ? 'hide' : 'reveal'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onTest}>
          test
        </Button>
        <Button size="sm" variant="ghost" className="text-rose-300" onClick={onDelete}>
          remove
        </Button>
      </div>
    </li>
  )
}
