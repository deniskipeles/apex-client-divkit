import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowUpRight,
  Boxes,
  CalendarPlus,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Share2,
  Trash2,
  UploadCloud,
} from 'lucide-react'
import {
  ApiError,
  day,
  type Api,
  type AppDetail,
  type AppStatus,
  type AppSummary,
  type DeveloperQuota,
  type SessionUser,
  type UserRecord,
  type ShareDocument,
  type ShareFormat,
} from '../api'
import { UserPickerModal, PickerTrigger } from '../components/EntityPickerModal'
import { BundleUploadModal } from '../components/BundleUploadModal'

/**
 * The handset's `manifest.id` rule (`WorkspaceBundleCodec.validateManifest`). A dash here is
 * sealed into every bundle and every phone answers "Rejected", so the field cannot hold one.
 */
const MANIFEST_ID = /^[a-z0-9_]{2,40}$/

const toManifestId = (raw: string): string =>
  raw.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+/, '').slice(0, 40)

const manifestIdIssue = (raw: string): string | null => {
  const id = raw.trim()
  if (!id || MANIFEST_ID.test(id)) return null
  const suggestion = toManifestId(id)
  return suggestion
    ? `the handset refuses "-": use ${suggestion} (lowercase letters, digits or _)`
    : 'the handset refuses anything outside a-z, 0-9 and _'
}
import { VersionsTable, WebhooksPanel } from '../components/panels'
import {
  Badge,
  Button,
  Card,
  ConfirmModal,
  CopyRow,
  EmptyState,
  Field,
  Meter,
  Modal,
  Spinner,
  StatusPill,
  TextArea,
  TextInput,
} from '../components/ui'

const WEBHOOK_EVENTS = [
  'app.created',
  'app.updated',
  'app.deleted',
  'schema.uploaded',
  'schema.verified',
  'schema.rejected',
  'schema.deleted',
] as const

const STATUS_FILTERS: Array<{ id: 'all' | AppStatus; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'draft', label: 'Draft' },
  { id: 'expired', label: 'Expired' },
  { id: 'revoked', label: 'Revoked' },
]

export function AppStudioPage({
  api,
  user,
  quota,
  onQuota,
  onError,
  onDone,
}: {
  api: Api
  user: SessionUser
  quota: DeveloperQuota | null
  onQuota: () => void
  onError: (message: string) => void
  onDone: (message: string) => void
}) {
  const isAdmin = user.role === 'admin'
  const [apps, setApps] = useState<AppSummary[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [detail, setDetail] = useState<AppDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [detailLoading, setDetailLoading] = useState(false)
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<'all' | AppStatus>('all')

  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)

  const fail = useCallback(
    (cause: unknown) => onError(cause instanceof Error ? cause.message : String(cause)),
    [onError],
  )

  const loadApps = useCallback(
    async (preferUid?: string) => {
      setLoading(true)
      try {
        const result = await api.listApps()
        setApps(result.apps)
        setSelected((current) => preferUid ?? current ?? result.apps[0]?.uid ?? null)
      } catch (cause) {
        fail(cause)
      } finally {
        setLoading(false)
      }
    },
    [api, fail],
  )

  useEffect(() => {
    void loadApps()
  }, [loadApps])

  useEffect(() => {
    if (!selected) {
      setDetail(null)
      return
    }
    let live = true
    setDetailLoading(true)
    api
      .getApp(selected)
      .then((result) => {
        if (live) setDetail(result)
      })
      .catch((cause) => {
        if (live) fail(cause)
      })
      .finally(() => {
        if (live) setDetailLoading(false)
      })
    return () => {
      live = false
    }
  }, [api, fail, selected])

  const refresh = async (message?: string) => {
    await loadApps(selected ?? undefined)
    if (selected) {
      try {
        setDetail(await api.getApp(selected))
      } catch (cause) {
        fail(cause)
      }
    }
    onQuota()
    if (message) onDone(message)
  }

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return apps.filter((app) => {
      if (status !== 'all' && app.status !== status) return false
      if (!needle) return true
      return (
        app.name.toLowerCase().includes(needle) ||
        app.uid.toLowerCase().includes(needle) ||
        (app.manifestId ?? '').toLowerCase().includes(needle)
      )
    })
  }, [apps, query, status])

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-violet-300/80">App Studio</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">
            {isAdmin ? 'Every workspace on this terminal' : 'Your workspaces'}
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-400">
            Upload a DivKit bundle, verify the version you want served, and hand the handset its update
            link. {isAdmin ? 'You own the terminal, so nothing here is capped.' : 'Every licence day comes out of your budget.'}
          </p>
        </div>
        <Button variant="primary" onClick={() => setCreating(true)} disabled={!isAdmin && (quota?.credits ?? 0) <= 0}>
          <Plus size={15} /> New app
        </Button>
      </header>

      {!isAdmin && quota && (
        <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-800/80 bg-ink-900/70 px-4 py-3.5 sm:grid-cols-2">
          <Meter
            used={Math.max(0, quota.maxWorkspaces - quota.usedWorkspaces)}
            max={quota.maxWorkspaces}
            label={`workspace slots (${quota.usedWorkspaces} in use)`}
            tone={quota.usedWorkspaces >= quota.maxWorkspaces && quota.maxWorkspaces > 0 ? 'fail' : 'accent'}
          />
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[11px] text-slate-400">licence-days left</span>
            <span className="text-lg font-semibold tabular-nums text-slate-100">{quota.credits}</span>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        <div className="space-y-3 xl:col-span-5">
          <div className="flex flex-col gap-2">
            <div className="relative">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search by name, uid or manifest…"
                className="w-full rounded-xl border border-slate-800 bg-slate-900/70 py-2.5 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-violet-500/70 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              {STATUS_FILTERS.map((filter) => (
                <button
                  key={filter.id}
                  onClick={() => setStatus(filter.id)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    status === filter.id
                      ? 'border-violet-500/60 bg-violet-500/15 text-violet-200'
                      : 'border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  {filter.label}
                </button>
              ))}
              <button
                onClick={() => void loadApps()}
                aria-label="refresh"
                className="ml-auto rounded-full border border-slate-800 p-1.5 text-slate-400 hover:text-white"
              >
                <RefreshCw size={12} />
              </button>
            </div>
          </div>

          {loading ? (
            <Card>
              <Spinner />
            </Card>
          ) : filtered.length === 0 ? (
            <Card>
              <EmptyState
                title={apps.length === 0 ? 'No workspace yet' : 'Nothing matches that filter'}
                body={
                  apps.length === 0
                    ? 'Create an app, then upload its DivKit bundle to serve it.'
                    : 'Clear the search or pick another status.'
                }
                action={
                  apps.length === 0 ? (
                    <Button variant="primary" onClick={() => setCreating(true)}>
                      <Plus size={14} /> New app
                    </Button>
                  ) : undefined
                }
              />
            </Card>
          ) : (
            <ul className="space-y-2">
              {filtered.map((app) => (
                <li key={app.uid}>
                  <button
                    onClick={() => setSelected(app.uid)}
                    className={`w-full rounded-xl border px-3.5 py-3 text-left transition-colors ${
                      selected === app.uid
                        ? 'border-violet-500/60 bg-violet-500/10'
                        : 'border-slate-800/80 bg-ink-900/60 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-100">{app.name}</p>
                        <p className="truncate font-mono text-[11px] text-slate-500">{app.uid}</p>
                      </div>
                      <StatusPill status={app.status} />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                      <span>{app.version ? `v${app.version}` : 'unpublished'}</span>
                      <span>{app.schemaCount} version{app.schemaCount === 1 ? '' : 's'}</span>
                      <span>{app.ownerEmail ?? 'no owner'}</span>
                      {app.expiresAt && <span>expires {day(app.expiresAt)}</span>}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="space-y-5 xl:col-span-7">
          {!selected ? (
            <Card>
              <EmptyState title="Pick a workspace" body="Its versions, licence and webhooks appear here." />
            </Card>
          ) : detailLoading && !detail ? (
            <Card>
              <Spinner label="loading the workspace…" />
            </Card>
          ) : detail ? (
            <>
              <AppHeaderCard
                app={detail.app}
                isAdmin={isAdmin}
                onEdit={() => setEditing(true)}
                onDelete={() => setDeleting(true)}
                onUpload={() => setUploading(true)}
              />

              <LicenceCard
                api={api}
                app={detail.app}
                user={user}
                quota={quota}
                onSaved={(message) => void refresh(message)}
                onError={onError}
              />

              <VersionsTable api={api} app={detail} onDone={(m) => void refresh(m)} onError={onError} />

              <WebhooksPanel
                api={api}
                app={detail}
                events={WEBHOOK_EVENTS}
                onDone={(m) => void refresh(m)}
                onError={onError}
              />
            </>
          ) : (
            <Card>
              <EmptyState title="Workspace unavailable" body="It may have been deleted. Refresh the list." />
            </Card>
          )}
        </div>
      </div>

      {creating && (
        <CreateAppModal
          api={api}
          user={user}
          quota={quota}
          onClose={() => setCreating(false)}
          onCreated={async (app) => {
            setCreating(false)
            onDone(`${app.uid} created`)
            await loadApps(app.uid)
            setSelected(app.uid)
            onQuota()
          }}
          onError={onError}
        />
      )}

      {editing && detail && (
        <EditAppModal
          api={api}
          app={detail.app}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false)
            await refresh('workspace updated')
          }}
          onError={onError}
        />
      )}

      {deleting && detail && (
        <ConfirmModal
          open
          title={`Delete ${detail.app.uid}?`}
          body={
            <p>
              Its versions, deliveries and links go with it. The handset that has it installed keeps the copy
              until it is updated or disconnected.
            </p>
          }
          requireText={detail.app.uid}
          confirmLabel="Delete workspace"
          busy={busy}
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            setBusy(true)
            try {
              await api.deleteApp(detail.app.uid)
              setDeleting(false)
              setDetail(null)
              setSelected(null)
              await loadApps()
              onQuota()
              onDone(`${detail.app.uid} deleted`)
            } catch (cause) {
              fail(cause)
            } finally {
              setBusy(false)
            }
          }}
        />
      )}

      {uploading && detail && (
        <BundleUploadModal
          open
          api={api}
          uid={detail.app.uid}
          canVerify
          onClose={() => setUploading(false)}
          onDone={(message) => void refresh(message)}
          onError={onError}
        />
      )}
    </div>
  )
}

function AppHeaderCard({
  app,
  isAdmin,
  onEdit,
  onDelete,
  onUpload,
}: {
  app: AppSummary
  isAdmin: boolean
  onEdit: () => void
  onDelete: () => void
  onUpload: () => void
}) {
  const [share, setShare] = useState<ShareDocument | null>(null)
  const [sharing, setSharing] = useState(false)
  const [format, setFormat] = useState<ShareFormat>('bin')

  const openShare = async () => {
    setSharing(true)
    try {
      const response = await fetch(app.urls.share)
      if (!response.ok) throw new ApiError(`share endpoint answered ${response.status}`, response.status)
      const document = (await response.json()) as ShareDocument
      setShare(document)
      // A gateway with no workspace key cannot seal a container, so offer what it can serve.
      setFormat(document.bin?.sealed ? 'bin' : 'json')
    } finally {
      setSharing(false)
    }
  }

  const variant = share ? (format === 'bin' ? share.bin : { url: share.url, qr: share.qr, sealed: true }) : null
  const qr = variant?.qr ?? null

  const downloadQr = () => {
    if (!qr) return
    const blob = new Blob([qr], { type: 'image/svg+xml' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `${app.uid}-${format === 'bin' ? 'workspace' : 'index'}-qr.svg`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  return (
    <Card
      title={app.name}
      subtitle={
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <code className="font-mono text-[11px] text-slate-400">{app.uid}</code>
          <StatusPill status={app.status} />
          {app.version && <Badge tone={app.verified ? 'ok' : 'warn'}>v{app.version}</Badge>}
        </span>
      }
      actions={
        <>
          <Button size="sm" onClick={onUpload}>
            <UploadCloud size={13} /> Upload
          </Button>
          <Button size="sm" onClick={onEdit} aria-label="workspace settings">
            <Settings2 size={13} /> Settings
          </Button>
          <Button size="sm" onClick={() => void openShare()} disabled={sharing} aria-label="share">
            <Share2 size={13} /> Share
          </Button>
          {isAdmin && (
            <Button size="sm" variant="ghost" className="text-rose-300" onClick={onDelete} aria-label="delete">
              <Trash2 size={13} />
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-3">
        {app.description && <p className="text-xs leading-relaxed text-slate-400">{app.description}</p>}
        <div className="flex flex-wrap gap-2">
          <a
            href={app.urls.index}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 px-2.5 py-1.5 text-[11px] text-slate-300 hover:border-violet-500/50 hover:text-white"
          >
            index.json <ArrowUpRight size={11} />
          </a>
          <a
            href={app.urls.bin}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-800 px-2.5 py-1.5 text-[11px] text-slate-300 hover:border-violet-500/50 hover:text-white"
          >
            workspace.bin <ArrowUpRight size={11} />
          </a>
        </div>
      </div>

      <Modal
        open={share !== null}
        title={`${app.name} · install link`}
        subtitle="Prod handsets pull the sealed container; dev builds import the plaintext bundle."
        onClose={() => setShare(null)}
        footer={
          <>
            <Button onClick={downloadQr} disabled={!qr}>
              Download .svg
            </Button>
            <Button variant="primary" onClick={() => setShare(null)}>
              Done
            </Button>
          </>
        }
      >
        {share && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-800 bg-slate-900/50 p-1">
              {(
                [
                  { id: 'bin', label: 'Prod · workspace.bin', hint: 'APXW, sealed' },
                  { id: 'json', label: 'Dev · index.json', hint: 'plaintext' },
                ] as const
              ).map((option) => {
                const available = option.id === 'json' || share.bin?.sealed
                return (
                  <button
                    key={option.id}
                    type="button"
                    disabled={!available}
                    onClick={() => setFormat(option.id)}
                    aria-pressed={format === option.id}
                    className={[
                      'rounded-md px-2 py-1.5 text-[11px] font-medium transition',
                      format === option.id
                        ? 'bg-violet-600 text-white'
                        : available
                          ? 'text-slate-300 hover:bg-slate-800/60'
                          : 'cursor-not-allowed text-slate-600',
                    ].join(' ')}
                  >
                    {option.label}
                    <span className="ml-1 font-normal opacity-60">{option.hint}</span>
                  </button>
                )
              })}
            </div>

            {format === 'bin' && !share.bin?.sealed ? (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] leading-relaxed text-amber-200">
                This gateway has no workspace key, so <code className="font-mono">workspace.bin</code> answers 404. Set{' '}
                <code className="font-mono">APEX_WORKSPACE_KEY</code> (or the app's own key) and reload.
              </p>
            ) : qr ? (
              <div
                className="mx-auto w-full max-w-[240px] rounded-xl bg-white p-3 [&_svg]:h-auto [&_svg]:w-full"
                dangerouslySetInnerHTML={{ __html: qr }}
              />
            ) : null}

            <CopyRow label={format === 'bin' ? 'workspace.bin' : 'index.json'} path={variant?.url ?? ''} />

            <p className="text-[11px] leading-relaxed text-slate-500">
              {format === 'bin'
                ? 'The handset decodes APXW with its build key, so the prod APK must be built with the same workspace key. Scan from the workspace QR scanner or the launcher dev tools.'
                : 'Plaintext bundle: dev builds import it, a prod build refuses it. Scan from the launcher dev tools → Scan QR, or paste it into Share link.'}{' '}
              The QR encodes the origin this browser used — open the dashboard on the address the handset can reach.
            </p>
          </div>
        )}
      </Modal>
    </Card>
  )
}

function LicenceCard({
  api,
  app,
  user,
  quota,
  onSaved,
  onError,
}: {
  api: Api
  app: AppSummary
  user: SessionUser
  quota: DeveloperQuota | null
  onSaved: (message: string) => void
  onError: (message: string) => void
}) {
  const isAdmin = user.role === 'admin'
  const [ownerEmail, setOwnerEmail] = useState(app.ownerEmail ?? '')
  const [ownerId, setOwnerId] = useState(app.ownerId ?? '')
  const [expiresAt, setExpiresAt] = useState(app.expiresAt ? app.expiresAt.slice(0, 10) : '')
  const [plan, setPlan] = useState(app.plan)
  const [revoked, setRevoked] = useState(app.revoked)
  const [busy, setBusy] = useState(false)

  const [users, setUsers] = useState<UserRecord[]>([])
  const [picking, setPicking] = useState(false)
  const [loadingUsers, setLoadingUsers] = useState(false)

  const [extendDays, setExtendDays] = useState('')
  const [extending, setExtending] = useState(false)

  useEffect(() => {
    setOwnerEmail(app.ownerEmail ?? '')
    setOwnerId(app.ownerId ?? '')
    setExpiresAt(app.expiresAt ? app.expiresAt.slice(0, 10) : '')
    setPlan(app.plan)
    setRevoked(app.revoked)
  }, [app])

  const openPicker = async () => {
    setPicking(true)
    setLoadingUsers(true)
    try {
      const result = await api.adminUsers()
      setUsers(result.users)
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoadingUsers(false)
    }
  }

  const save = async (patch: Record<string, unknown>, message: string) => {
    setBusy(true)
    try {
      await api.setLicense(app.uid, patch)
      onSaved(message)
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const extend = async () => {
    const days = Number(extendDays)
    if (!Number.isFinite(days) || days <= 0) return
    setExtending(true)
    try {
      await api.setLicense(app.uid, { days })
      setExtendDays('')
      onSaved(`licence extended to ${days} day(s)`)
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setExtending(false)
    }
  }

  const remaining = quota?.credits ?? 0
  const cap = quota?.maxLicenceDays ?? 0

  return (
    <Card title="Licence" subtitle={isAdmin ? 'Who owns it, when it expires and whether it is served.' : 'Renew it from your budget.'}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {isAdmin ? (
          <PickerTrigger
            label="Owner"
            hint="any ApexKit account, whichever role it holds"
            valueLabel={ownerEmail || null}
            placeholder="Select an account…"
            onOpen={() => void openPicker()}
            onClear={() => {
              setOwnerEmail('')
              setOwnerId('')
            }}
          />
        ) : (
          <Field label="Owner">
            <TextInput value={ownerEmail} disabled />
          </Field>
        )}
        <Field label="Expires" hint="a date; empty means no expiry">
          <input
            type="date"
            value={expiresAt}
            onChange={(event) => setExpiresAt(event.target.value)}
            className="w-full rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5 text-sm text-slate-100 focus:border-violet-500/70 focus:outline-none"
          />
        </Field>
        <Field label="Plan">
          <TextInput value={plan} onChange={(event) => setPlan(event.target.value)} placeholder="standard" />
        </Field>
        <Field label="Serving" hint="a kill switch, independent of the date">
          <label className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5 text-sm">
            <input
              type="checkbox"
              checked={!revoked}
              onChange={(event) => setRevoked(!event.target.checked)}
              className="size-4 accent-violet-500"
            />
            <span className="text-slate-300">{revoked ? 'not served' : 'served'}</span>
          </label>
        </Field>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          disabled={busy}
          onClick={() =>
            void save(
              {
                ...(isAdmin
                  ? { ownerEmail: ownerEmail.trim() || null, ownerId: ownerId || null }
                  : {}),
                expiresAt: expiresAt || null,
                plan: plan.trim() || 'standard',
                revoked,
              },
              'licence updated',
            )
          }
        >
          {busy ? 'saving…' : 'Save licence'}
        </Button>
        {!isAdmin && (
          <>
            <span className="text-[11px] text-slate-500">
              {remaining} day(s) left{cap > 0 ? ` · ${cap} max per workspace` : ''}
            </span>
            <div className="flex items-center gap-1.5">
              <TextInput
                value={extendDays}
                onChange={(event) => setExtendDays(event.target.value)}
                inputMode="numeric"
                placeholder="days"
                className="w-24"
              />
              <Button onClick={() => void extend()} disabled={extending || !extendDays}>
                <CalendarPlus size={13} /> {extending ? 'extending…' : 'Extend'}
              </Button>
            </div>
          </>
        )}
      </div>

      {isAdmin && (
        <UserPickerModal
          open={picking}
          users={users}
          loading={loadingUsers}
          selectedEmail={ownerEmail}
          onClose={() => setPicking(false)}
          onSelect={(picked) => {
            setOwnerEmail(picked.email)
            setOwnerId(picked.id)
            setPicking(false)
          }}
        />
      )}
    </Card>
  )
}

function CreateAppModal({
  api,
  user,
  quota,
  onClose,
  onCreated,
  onError,
}: {
  api: Api
  user: SessionUser
  quota: DeveloperQuota | null
  onClose: () => void
  onCreated: (app: AppSummary) => void
  onError: (message: string) => void
}) {
  const isAdmin = user.role === 'admin'
  const [uid, setUid] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [manifestId, setManifestId] = useState('')
  const [days, setDays] = useState(String(quota?.maxLicenceDays || 30))
  const [owner, setOwner] = useState<UserRecord | null>(null)
  const [users, setUsers] = useState<UserRecord[]>([])
  const [picking, setPicking] = useState(false)
  const [loadingUsers, setLoadingUsers] = useState(false)
  const [busy, setBusy] = useState(false)

  const remaining = quota?.credits ?? 0
  const cap = quota?.maxLicenceDays ?? 0
  const requested = Number(days) || 0
  const after = isAdmin ? null : remaining - requested

  const openPicker = async () => {
    setPicking(true)
    setLoadingUsers(true)
    try {
      setUsers((await api.adminUsers()).users)
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoadingUsers(false)
    }
  }

  const submit = async () => {
    setBusy(true)
    try {
      const created = await api.createApp({
        uid: uid.trim().toLowerCase(),
        name: name.trim() || uid.trim(),
        description: description.trim(),
        ...(manifestId.trim() ? { manifestId: manifestId.trim() } : {}),
        ...(isAdmin ? { days: requested || undefined, ownerEmail: owner?.email ?? null, ownerId: owner?.id ?? null } : { days: requested }),
      })
      onCreated(created)
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const blocked = !uid.trim() || (!isAdmin && (requested <= 0 || (cap > 0 && requested > cap) || requested > remaining))

  return (
    <Modal
      open
      title="New app"
      subtitle="An app is the workspace record; the bundle is uploaded after it exists."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={busy || blocked}>
            {busy ? 'creating…' : 'Create app'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="uid" hint="a-z, 0-9, - or _; the handset's manifest id">
            <TextInput
              value={uid}
              onChange={(event) => setUid(event.target.value)}
              placeholder="acme_pos"
              autoComplete="off"
            />
          </Field>
          <Field label="Name">
            <TextInput value={name} onChange={(event) => setName(event.target.value)} placeholder="Acme POS" />
          </Field>
        </div>
        <Field label="Description" hint="optional">
          <TextArea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="what this workspace is for"
          />
        </Field>
        <Field
          label="Manifest id"
          hint="optional — the bundle's `manifest.id`, when it differs from the uid. Lowercase letters, digits or _; a - is refused by the handset"
          error={manifestIdIssue(manifestId)}
        >
          <TextInput
            value={manifestId}
            onChange={(event) => setManifestId(toManifestId(event.target.value))}
            placeholder="acme_pos"
          />
        </Field>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field
            label="Licence days"
            hint={
              isAdmin
                ? 'an admin licence is not capped'
                : `${remaining} day(s) left${cap > 0 ? `, ${cap} max per workspace` : ''}`
            }
          >
            <TextInput value={days} onChange={(event) => setDays(event.target.value)} inputMode="numeric" />
          </Field>
          {isAdmin ? (
            <PickerTrigger
              label="Owner"
              hint="optional — an account to hand the workspace to"
              valueLabel={owner?.email ?? null}
              placeholder="Select an account…"
              onOpen={() => void openPicker()}
              onClear={() => setOwner(null)}
            />
          ) : (
            <Field label="Owner">
              <TextInput value={user.email} disabled />
            </Field>
          )}
        </div>

        {after !== null && (
          <p className={`text-[11px] ${after < 0 ? 'text-rose-300' : 'text-slate-500'}`}>
            {after < 0
              ? `That is ${-after} day(s) more than your budget allows.`
              : `${after} licence-day(s) would remain after creating it.`}
          </p>
        )}
      </div>

      {isAdmin && (
        <UserPickerModal
          open={picking}
          users={users}
          loading={loadingUsers}
          selectedEmail={owner?.email ?? null}
          onClose={() => setPicking(false)}
          onSelect={(picked) => {
            setOwner(picked)
            setPicking(false)
          }}
        />
      )}
    </Modal>
  )
}

function EditAppModal({
  api,
  app,
  onClose,
  onSaved,
  onError,
}: {
  api: Api
  app: AppSummary
  onClose: () => void
  onSaved: () => void
  onError: (message: string) => void
}) {
  const [name, setName] = useState(app.name)
  const [description, setDescription] = useState(app.description)
  const [manifestId, setManifestId] = useState(app.manifestId ?? '')
  const [workspaceKey, setWorkspaceKey] = useState('')
  const [reveal, setReveal] = useState(false)
  const [busy, setBusy] = useState(false)

  return (
    <Modal
      open
      title="Workspace settings"
      subtitle={app.uid}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await api.updateApp(app.uid, {
                  name: name.trim() || app.name,
                  description: description.trim(),
                  manifestId: manifestId.trim() || null,
                  ...(workspaceKey.trim() ? { workspaceKey: workspaceKey.trim() } : {}),
                })
                onSaved()
              } catch (cause) {
                onError(cause instanceof Error ? cause.message : String(cause))
              } finally {
                setBusy(false)
              }
            }}
          >
            {busy ? 'saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Name">
          <TextInput value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label="Description">
          <TextArea value={description} onChange={(event) => setDescription(event.target.value)} />
        </Field>
        <Field
          label="Manifest id"
          hint="the bundle's `manifest.id`; empty clears it. Lowercase letters, digits or _ — a - makes every phone reject the bundle"
          error={manifestIdIssue(manifestId)}
        >
          <TextInput value={manifestId} onChange={(event) => setManifestId(toManifestId(event.target.value))} />
        </Field>
        <Field label="Workspace key" hint="64 hex, base64 or a passphrase; leave empty to keep the deployment key">
          <div className="flex gap-1.5">
            <TextInput
              type={reveal ? 'text' : 'password'}
              value={workspaceKey}
              onChange={(event) => setWorkspaceKey(event.target.value)}
              placeholder="unchanged"
              autoComplete="off"
            />
            <Button type="button" onClick={() => setReveal(!reveal)} aria-label="toggle key visibility">
              {reveal ? <EyeOff size={14} /> : <Eye size={14} />}
            </Button>
          </div>
        </Field>
        <p className="flex items-start gap-1.5 text-[11px] text-slate-500">
          <Boxes size={12} className="mt-0.5 shrink-0" />
          The key seals `workspace.bin`. Changing it means every handset needs the new bundle.
        </p>
      </div>
    </Modal>
  )
}
