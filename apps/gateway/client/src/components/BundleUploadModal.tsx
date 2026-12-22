import { useEffect, useMemo, useRef, useState } from 'react'
import { unzipSync } from 'fflate'
import { AlertTriangle, FileArchive, FileJson, UploadCloud } from 'lucide-react'
import type { WorkspaceStructure } from '../../../shared/workspace-bundle'
import { packWorkspaceUpload } from '../../../shared/workspace-bundle'
import type { Api, SchemaRecord } from '../api'
import { Badge, Button, Field, Modal, TextArea, TextInput } from './ui'

export const MAX_SCHEMA_BYTES = 5 * 1024 * 1024
/** A workspace folder zip may be larger than the packed document it becomes. */
export const MAX_UPLOAD_BYTES = 32 * 1024 * 1024

/** The fields a bundle is read for before it is sent anywhere. */
export interface BundlePreview {
  format: string | null
  manifestId: string | null
  title: string | null
  version: string | null
  cards: number | null
  collections: number | null
  icons: number | null
}

const countOf = (value: unknown): number | null =>
  Array.isArray(value) ? value.length : value && typeof value === 'object' ? Object.keys(value).length : null

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)

/**
 * Reads what the dashboard can show about a bundle without knowing the workspace's nouns: the
 * format tag, the manifest identity, a version to prefill and how many of each part there are.
 */
export function previewBundle(document: unknown): BundlePreview {
  const root = (document ?? {}) as Record<string, unknown>
  const manifest = (root.manifest ?? {}) as Record<string, unknown>
  const meta = (root.meta ?? {}) as Record<string, unknown>
  const metaVersion = (meta.version ?? {}) as Record<string, unknown>
  const versionParts = [metaVersion.major, metaVersion.minor, metaVersion.patch].filter(
    (part) => typeof part === 'number' || typeof part === 'string',
  )
  return {
    format: textOf(root.format),
    manifestId: textOf(manifest.id),
    title: textOf(manifest.title),
    version:
      textOf(manifest.version) ??
      textOf(root.version) ??
      (versionParts.length ? versionParts.join('.') : null),
    cards: countOf(root.cards) ?? countOf((root.hub as Record<string, unknown> | undefined)?.cards),
    collections: countOf(root.collections),
    icons: countOf(root.icons),
  }
}

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function BundleUploadModal({
  open,
  api,
  uid,
  canVerify,
  onClose,
  onDone,
  onError,
}: {
  open: boolean
  api: Api
  uid: string
  /** A developer and an admin both publish; the checkbox is only offered when they may. */
  canVerify: boolean
  onClose: () => void
  onDone: (message: string) => void
  onError: (message: string) => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<BundlePreview | null>(null)
  const [scan, setScan] = useState<WorkspaceStructure | null>(null)
  const [invalid, setInvalid] = useState<string | null>(null)
  const [version, setVersion] = useState('')
  const [name, setName] = useState('')
  const [notes, setNotes] = useState('')
  const [publishNow, setPublishNow] = useState(canVerify)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setFile(null)
    setPreview(null)
    setScan(null)
    setInvalid(null)
    setVersion('')
    setName('')
    setNotes('')
    setPublishNow(canVerify)
    setBusy(false)
  }, [open, canVerify])

  const take = async (candidate: File | undefined) => {
    if (!candidate) return
    setInvalid(null)
    setPreview(null)
    setScan(null)
    setFile(null)
    const lower = candidate.name.toLowerCase()

    if (lower.endsWith('.zip')) {
      if (candidate.size > MAX_UPLOAD_BYTES) {
        setInvalid(`That zip is ${sizeLabel(candidate.size)}; the limit is ${sizeLabel(MAX_UPLOAD_BYTES)}.`)
        return
      }
      let found: WorkspaceStructure
      try {
        // The gateway's own scanner, so the preview and the 422 cannot disagree.
        const packed = await packWorkspaceUpload(new Uint8Array(await candidate.arrayBuffer()), unzipSync)
        found = packed.structure
      } catch (cause) {
        const issues = (cause as { issues?: string[] }).issues
        setInvalid(
          issues?.length
            ? issues.join(' ')
            : `That is not a readable zip: ${cause instanceof Error ? cause.message : String(cause)}`,
        )
        return
      }
      setFile(candidate)
      setScan(found)
      setPreview({
        format: 'apex.workspace/1',
        manifestId: found.manifestId,
        title: found.title,
        version: found.version,
        cards: found.cards.length,
        collections: found.collections.length,
        icons: found.icons ? 1 : null,
      })
      if (found.warnings.length) setInvalid(found.warnings.join(' '))
      if (found.version) setVersion(found.version)
      if (found.title) setName(found.title)
      return
    }

    if (!lower.endsWith('.json')) {
      setInvalid('Upload the workspace folder as a `.zip`, or a packed `.json` bundle.')
      return
    }
    if (candidate.size > MAX_SCHEMA_BYTES) {
      setInvalid(`That file is ${sizeLabel(candidate.size)}; the limit is ${sizeLabel(MAX_SCHEMA_BYTES)}.`)
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(await candidate.text())
    } catch (cause) {
      setInvalid(`That is not valid JSON: ${cause instanceof Error ? cause.message : String(cause)}`)
      return
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      setInvalid('A bundle is a JSON object with a `manifest`.')
      return
    }
    const found = previewBundle(parsed)
    setFile(candidate)
    setPreview(found)
    if (found.version) setVersion(found.version)
    if (found.title) setName(found.title)
  }

  const submit = async () => {
    if (!file) return
    setBusy(true)
    try {
      const uploaded = await api.upload(uid, file, version.trim(), notes.trim(), name.trim())
      const scanned = uploaded.structure
      const summary = scanned
        ? `${scanned.source === 'zip' ? `${scanned.files.length} files · ` : ''}${scanned.cards.length} cards · ${scanned.collections.length} collections`
        : ''
      if (publishNow) {
        await api.verify(uid, uploaded.id)
        onDone(`v${uploaded.version} uploaded and published${summary ? ` — ${summary}` : ''}`)
      } else {
        onDone(`v${uploaded.version} uploaded${summary ? ` — ${summary}` : ''} — verify it to serve it`)
      }
      onClose()
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      title="Upload a workspace bundle"
      subtitle={`${uid} · a workspace folder .zip (or a packed .json), sealed to APXW on read`}
      onClose={onClose}
      wide
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={submit}
            disabled={busy || !file || !version.trim() || Boolean(invalid)}
          >
            {busy ? 'uploading…' : publishNow ? 'Upload & publish' : 'Upload'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault()
            setDragging(false)
            void take(event.dataTransfer.files?.[0])
          }}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') inputRef.current?.click()
          }}
          className={`flex cursor-pointer flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-4 py-8 text-center transition-colors ${
            dragging ? 'border-violet-500 bg-violet-500/10' : 'border-slate-800 hover:border-violet-500/50'
          }`}
        >
          <UploadCloud size={22} className="text-violet-300" />
          <p className="text-sm text-slate-200">
            {file ? file.name : 'Drop the workspace folder .zip here, or click to browse'}
          </p>
          <p className="text-[11px] text-slate-500">
            {file
              ? `${sizeLabel(file.size)} · ${scan ? `${scan.files.length} files scanned` : 'packed JSON'}`
              : `workspace.json + card.json + tools/ + collections/ · zip up to ${sizeLabel(MAX_UPLOAD_BYTES)}`}
          </p>
          <p className="max-w-md text-[11px] text-slate-500">
            Zip the <span className="text-slate-300">whole workspace folder</span> (the folder holding
            <code className="mx-1 rounded bg-slate-800/70 px-1 text-slate-300">workspace.json</code>
            and <code className="mx-1 rounded bg-slate-800/70 px-1 text-slate-300">card.json</code>) — a
            zipped <code className="mx-1 rounded bg-slate-800/70 px-1 text-slate-300">index.json</code> is
            also a complete app on its own. Publishing individual JSON files one by one is what breaks a
            tree: the gateway reads the whole structure, stamps the licence and seals it.
          </p>
          <input
            ref={inputRef}
            type="file"
            accept=".zip,.json,application/zip,application/json"
            className="hidden"
            onChange={(event) => void take(event.target.files?.[0])}
          />
        </div>

        {invalid && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-200">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span>{invalid}</span>
          </div>
        )}

        {preview && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium text-slate-300">
              {scan ? <FileArchive size={14} className="text-violet-300" /> : <FileJson size={14} className="text-violet-300" />}
              {scan ? 'Scanned workspace tree' : 'Bundle preview'}
              {scan?.root && <Badge tone="muted">{scan.root}/</Badge>}
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px] sm:grid-cols-3">
              <div>
                <dt className="text-slate-500">format</dt>
                <dd className="truncate text-slate-200">{preview.format ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-500">manifest id</dt>
                <dd className="truncate font-mono text-slate-200">{preview.manifestId ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-500">title</dt>
                <dd className="truncate text-slate-200">{preview.title ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-500">cards</dt>
                <dd className="text-slate-200">{preview.cards ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-500">collections</dt>
                <dd className="text-slate-200">{preview.collections ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-500">icons</dt>
                <dd className="text-slate-200">{preview.icons ?? '—'}</dd>
              </div>
            </dl>

            {scan && (
              <div className="mt-3 space-y-2">
                {scan.errors.length === 0 ? (
                  <p className="text-[11px] text-emerald-300">Structure verified locally; the gateway re-scans it.</p>
                ) : (
                  <ul className="space-y-0.5 text-[11px] text-rose-300">
                    {scan.errors.map((issue) => (
                      <li key={issue}>• {issue}</li>
                    ))}
                  </ul>
                )}
                <details className="rounded-lg border border-slate-800/70 bg-ink-950/40 px-2.5 py-1.5">
                  <summary className="cursor-pointer text-[11px] text-slate-400">
                    {scan.files.length} files
                  </summary>
                  <ul className="mt-1.5 max-h-40 space-y-0.5 overflow-auto font-mono text-[10px] text-slate-400">
                    {scan.files.map((name) => (
                      <li key={name} className="truncate">
                        {name}
                      </li>
                    ))}
                  </ul>
                </details>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Version" hint="required — `1.2.0`">
            <TextInput
              value={version}
              onChange={(event) => setVersion(event.target.value)}
              placeholder="1.0.0"
              autoComplete="off"
            />
          </Field>
          <Field label="Name" hint="optional — defaults to the file name">
            <TextInput value={name} onChange={(event) => setName(event.target.value)} placeholder="Acme POS" />
          </Field>
        </div>

        <Field label="Notes" hint="optional — shown in the version list">
          <TextArea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="what changed" />
        </Field>

        {canVerify && (
          <label className="flex items-start gap-2 rounded-xl border border-slate-800 bg-slate-900/50 px-3 py-2.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={publishNow}
              onChange={(event) => setPublishNow(event.target.checked)}
              className="mt-0.5 size-4 accent-violet-500"
            />
            <span>
              Publish immediately
              <span className="block text-[11px] text-slate-500">
                Verifying is what makes the version servable; unverified uploads answer 404.
              </span>
            </span>
          </label>
        )}
      </div>
    </Modal>
  )
}

export function BundleInspectorModal({
  open,
  api,
  uid,
  schema,
  onClose,
  onError,
}: {
  open: boolean
  api: Api
  uid: string
  schema: SchemaRecord | null
  onClose: () => void
  onError: (message: string) => void
}) {
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState<'summary' | 'raw'>('summary')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!open || !schema) return
    setTab('summary')
    setText('')
    setLoading(true)
    api
      .downloadSchemaText(uid, schema.id)
      .then(setText)
      .catch((cause) => onError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setLoading(false))
  }, [api, onError, open, schema, uid])

  const parsed = useMemo(() => {
    if (!text) return null
    try {
      return JSON.parse(text) as Record<string, unknown>
    } catch {
      return null
    }
  }, [text])

  const summary = useMemo(() => (parsed ? previewBundle(parsed) : null), [parsed])

  return (
    <Modal
      open={open}
      title={schema ? `v${schema.version}` : 'Bundle'}
      subtitle={schema ? `${schema.name} · ${schema.sha256.slice(0, 16)}…` : undefined}
      onClose={onClose}
      wide
      footer={
        <>
          {schema && (
            <Badge tone={schema.verified ? 'ok' : 'warn'}>{schema.verified ? 'verified' : 'unverified'}</Badge>
          )}
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      <div className="mb-3 flex gap-1 rounded-xl border border-slate-800/80 bg-ink-950/50 p-1">
        {(['summary', 'raw'] as const).map((id) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-medium ${
              tab === id ? 'bg-violet-600/90 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            {id === 'summary' ? 'Summary' : 'Raw JSON'}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="py-6 text-center text-xs text-slate-400">loading the stored bundle…</p>
      ) : !parsed ? (
        <p className="py-6 text-center text-xs text-rose-300">The stored document is not valid JSON.</p>
      ) : tab === 'summary' ? (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-3">
            <div>
              <dt className="text-slate-500">format</dt>
              <dd className="truncate text-slate-200">{summary?.format ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-500">manifest id</dt>
              <dd className="truncate font-mono text-slate-200">{summary?.manifestId ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-500">title</dt>
              <dd className="truncate text-slate-200">{summary?.title ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-500">cards</dt>
              <dd className="text-slate-200">{summary?.cards ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-500">collections</dt>
              <dd className="text-slate-200">{summary?.collections ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-500">icons</dt>
              <dd className="text-slate-200">{summary?.icons ?? '—'}</dd>
            </div>
          </dl>

          {Array.isArray(parsed.cards) && parsed.cards.length > 0 && (
            <div>
              <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">cards</h3>
              <ul className="space-y-1">
                {(parsed.cards as Array<Record<string, unknown>>).slice(0, 40).map((card, index) => (
                  <li
                    key={String(card.id ?? index)}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-slate-900/50 px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="truncate text-slate-200">
                      {String(card.name ?? card.id ?? card.title ?? `#${index}`)}
                    </span>
                    <span className="shrink-0 text-slate-500">{String(card.title ?? '')}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {Array.isArray(parsed.collections) && parsed.collections.length > 0 && (
            <div>
              <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                collections
              </h3>
              <ul className="space-y-1">
                {(parsed.collections as Array<Record<string, unknown>>).slice(0, 40).map((collection, index) => (
                  <li
                    key={String(collection.name ?? index)}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-slate-900/50 px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="truncate font-mono text-slate-200">
                      {String(collection.name ?? `#${index}`)}
                    </span>
                    <span className="shrink-0 text-slate-500">
                      {(() => {
                        const fields = (collection.schema as Record<string, unknown> | undefined)?.fields ?? collection.fields
                        return Array.isArray(fields) ? `${fields.length} fields` : ''
                      })()}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex justify-end">
            <Button
              size="sm"
              onClick={() => {
                void navigator.clipboard?.writeText(text)
                setCopied(true)
                window.setTimeout(() => setCopied(false), 1200)
              }}
            >
              {copied ? 'copied' : 'copy JSON'}
            </Button>
          </div>
          <pre className="max-h-[55dvh] overflow-auto rounded-xl border border-slate-800 bg-ink-950/80 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
            {text}
          </pre>
        </div>
      )}
    </Modal>
  )
}
