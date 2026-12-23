import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, FileArchive, ShieldCheck } from 'lucide-react'
import type { Api, SchemaRecord, SchemaStructure } from '../api'
import { Badge, Button, Modal, Spinner } from './ui'

const text = (value: unknown): string => (value === null || value === undefined ? '—' : String(value))

/**
 * What the gateway will actually serve for a stored version.
 *
 * The upload scan answers for a zip that is gone by the time it is published, so this re-reads the
 * stored document: its tree, the licence the gateway stamps from the app row (never the archive's
 * claim) and the two install links. A version is only worth publishing when this scan is clean.
 */
export function BundleStructureModal({
  open,
  api,
  uid,
  schema,
  canPublish,
  onClose,
  onPublish,
  onError,
}: {
  open: boolean
  api: Api
  uid: string
  schema: SchemaRecord | null
  /** A verified version that is not the served one can be published from here. */
  canPublish: boolean
  onClose: () => void
  onPublish: (schema: SchemaRecord) => Promise<void>
  onError: (message: string) => void
}) {
  const [scan, setScan] = useState<SchemaStructure | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open || !schema) return
    let live = true
    setScan(null)
    setLoading(true)
    api
      .schemaStructure(uid, schema.id)
      .then((result) => {
        if (live) setScan(result)
      })
      .catch((cause) => {
        if (live) onError(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [api, onError, open, schema, uid])

  const structure = scan?.structure
  const clean = Boolean(structure) && (structure?.errors.length ?? 1) === 0
  const access = scan?.access ?? null

  return (
    <Modal
      open={open}
      wide
      title={schema ? `v${schema.version} · gateway verification` : 'Gateway verification'}
      subtitle={`${uid} · re-scanned from the stored document, not the upload`}
      onClose={onClose}
      footer={
        <>
          {schema && (
            <Badge tone={scan?.published ? 'ok' : schema.verified ? 'warn' : 'muted'}>
              {scan?.published ? 'served now' : schema.verified ? 'verified, not served' : 'unverified'}
            </Badge>
          )}
          <Button onClick={onClose} disabled={busy}>
            Close
          </Button>
          {schema && canPublish && clean && !scan?.published && (
            <Button
              variant="primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  await onPublish(schema)
                  onClose()
                } finally {
                  setBusy(false)
                }
              }}
            >
              <ShieldCheck size={14} /> {busy ? 'publishing…' : 'Verify & publish'}
            </Button>
          )}
        </>
      }
    >
      {loading ? (
        <Spinner label="re-scanning the stored bundle…" />
      ) : !structure ? (
        <p className="py-6 text-center text-xs text-rose-300">The scan could not be read.</p>
      ) : (
        <div className="space-y-4">
          <div
            className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs ${
              clean
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            {clean ? <CheckCircle2 size={14} className="mt-0.5 shrink-0" /> : <AlertTriangle size={14} className="mt-0.5 shrink-0" />}
            <div className="space-y-1">
              <p>
                {clean
                  ? `Structure verified — ${structure.cards.length} cards, ${structure.collections.length} collections, hub ${text(structure.hub)}.`
                  : 'The stored bundle has structural problems, so publishing it would serve a broken workspace.'}
              </p>
              {structure.errors.map((issue) => (
                <p key={issue}>• {issue}</p>
              ))}
            </div>
          </div>

          {structure.warnings.length > 0 && (
            <ul className="space-y-1 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
              {structure.warnings.map((issue) => (
                <li key={issue}>• {issue}</li>
              ))}
            </ul>
          )}

          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3">
            <div>
              <dt className="text-slate-500">origin</dt>
              <dd className="text-slate-200">
                {structure.source === 'zip' ? 'workspace folder zip' : 'packed json'}
                {structure.root ? <span className="ml-1 text-slate-500">({structure.root}/)</span> : null}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">manifest id</dt>
              <dd className="truncate font-mono text-slate-200">{text(structure.manifestId)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">version</dt>
              <dd className="text-slate-200">{text(structure.version)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">hub</dt>
              <dd className="truncate font-mono text-slate-200">{text(structure.hub)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">icons</dt>
              <dd className="text-slate-200">{text(structure.icons)}</dd>
            </div>
            <div>
              <dt className="text-slate-500">document</dt>
              <dd className="text-slate-200">{structure.bytes} bytes</dd>
            </div>
          </dl>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">cards</h3>
              <ul className="flex flex-wrap gap-1">
                {structure.cards.length === 0 ? (
                  <li className="text-[11px] text-slate-500">none</li>
                ) : (
                  structure.cards.map((name) => (
                    <li key={name}>
                      <Badge tone="muted">{name}</Badge>
                    </li>
                  ))
                )}
              </ul>
            </div>
            <div>
              <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                collections
              </h3>
              <ul className="flex flex-wrap gap-1">
                {structure.collections.length === 0 ? (
                  <li className="text-[11px] text-slate-500">none</li>
                ) : (
                  structure.collections.map((name) => (
                    <li key={name}>
                      <Badge tone="muted">{name}</Badge>
                    </li>
                  ))
                )}
              </ul>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-300">
              <ShieldCheck size={14} className="text-violet-300" /> controls stamped on every read
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px] sm:grid-cols-3">
              <div>
                <dt className="text-slate-500">workspace uid</dt>
                <dd className="truncate font-mono text-slate-200">{text(access?.workspaceUid)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">issued</dt>
                <dd className="truncate text-slate-200">{text(access?.issuedAt)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">expires</dt>
                <dd className="truncate text-slate-200">{text(access?.expiresAt)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">plan</dt>
                <dd className="truncate text-slate-200">{text(access?.plan)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">app status</dt>
                <dd className="truncate text-slate-200">{text(scan?.status)}</dd>
              </div>
            </dl>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
              Expiry, plan and the workspace identity come from the gateway's app row — an upload
              cannot extend its own licence or rename the workspace. The controls are stamped into
              the plaintext <code className="font-mono">index.json</code> and the sealed{' '}
              <code className="font-mono">workspace.bin</code> alike.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-2 text-[11px] sm:grid-cols-2">
            <div className="rounded-lg border border-slate-800/70 bg-ink-950/40 px-2.5 py-1.5">
              <p className="text-slate-500">dev · index.json</p>
              <p className="truncate font-mono text-slate-300">{text(scan?.served.index)}</p>
            </div>
            <div className="rounded-lg border border-slate-800/70 bg-ink-950/40 px-2.5 py-1.5">
              <p className="text-slate-500">prod · workspace.bin</p>
              <p className="truncate font-mono text-slate-300">
                {scan?.served.bin ?? 'no workspace key — set APEX_WORKSPACE_KEY or the app key'}
              </p>
            </div>
          </div>

          <details className="rounded-lg border border-slate-800/70 bg-ink-950/40 px-2.5 py-1.5">
            <summary className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-400">
              <FileArchive size={12} /> {structure.files.length} files in the uploaded tree
            </summary>
            <ul className="mt-1.5 max-h-40 space-y-0.5 overflow-auto font-mono text-[10px] text-slate-400">
              {structure.files.length === 0 ? (
                <li>no tree — this version was uploaded as one packed document</li>
              ) : (
                structure.files.map((name) => (
                  <li key={name} className="truncate">
                    {name}
                  </li>
                ))
              )}
            </ul>
          </details>
        </div>
      )}
    </Modal>
  )
}
