import { useMemo, useState, type ReactNode } from 'react'
import { Download, QrCode } from 'lucide-react'
import {
  bytes,
  day,
  when,
  type Api,
  type Complaint,
  type ComplaintStatus,
  type MyWorkspace,
  type Overview,
  type RequestStatus,
  type SessionUser,
  type WorkspaceRequest,
} from '../api'
import { PickerTrigger, WorkspacePickerModal } from '../components/EntityPickerModal'
import {
  Badge,
  Button,
  Card,
  CopyRow,
  EmptyState,
  Field,
  Modal,
  Stat,
  StatusPill,
  TextArea,
  TextInput,
} from '../components/ui'

export function PageHeader({
  eyebrow,
  title,
  body,
  actions,
}: {
  eyebrow: string
  title: string
  body: string
  actions?: ReactNode
}) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-violet-300/80">{eyebrow}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">{title}</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-400">{body}</p>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  )
}

const FILTERS = <T extends string>(options: Array<{ id: T | 'all'; label: string }>, value: T | 'all', onChange: (id: T | 'all') => void) => (
  <div className="flex flex-wrap gap-1">
    {options.map((option) => (
      <button
        key={option.id}
        onClick={() => onChange(option.id)}
        className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
          value === option.id
            ? 'border-violet-500/60 bg-violet-500/15 text-violet-200'
            : 'border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
        }`}
      >
        {option.label}
      </button>
    ))}
  </div>
)

export function OverviewPage({
  user,
  summary,
  workspaces,
  requests,
  complaints,
  onNavigate,
}: {
  user: SessionUser
  summary: Overview
  workspaces: MyWorkspace[]
  requests: WorkspaceRequest[]
  complaints: Complaint[]
  onNavigate: (route: 'workspaces' | 'requests' | 'complaints' | 'admin') => void
}) {
  const greeting = useMemo(() => {
    const hour = new Date().getHours()
    if (hour < 12) return 'Good morning'
    if (hour < 18) return 'Good afternoon'
    return 'Good evening'
  }, [])

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Overview"
        title={`${greeting}${user.name ? `, ${user.name.split(' ')[0]}` : ''}`}
        body="Your workspaces, the requests in flight and the tickets you have raised — one page."
        actions={
          <>
            <Button onClick={() => onNavigate('requests')}>Request a workspace</Button>
            <Button variant="primary" onClick={() => onNavigate('complaints')}>
              Report a problem
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Workspaces" value={summary.workspaces} hint={`${summary.activeWorkspaces} active`} />
        <Stat
          label="Pending requests"
          value={summary.pendingRequests}
          hint="awaiting review"
          tone={summary.pendingRequests > 0 ? 'warn' : undefined}
        />
        <Stat
          label="Open tickets"
          value={summary.openComplaints}
          hint="in progress or new"
          tone={summary.openComplaints > 0 ? 'warn' : undefined}
        />
        <Stat
          label="Role"
          value={user.role === 'admin' ? 'Administrator' : user.role === 'developer' ? 'Developer' : 'Client'}
          hint={user.email}
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card
          title="Your workspaces"
          subtitle="Status, version and how long the licence has left."
          actions={
            <Button variant="ghost" size="sm" onClick={() => onNavigate('workspaces')}>
              open all
            </Button>
          }
        >
          {workspaces.length === 0 ? (
            <EmptyState
              title="No workspace yet"
              body="Ask for one and an administrator will provision it against your account."
              action={
                <Button variant="primary" onClick={() => onNavigate('requests')}>
                  Request a workspace
                </Button>
              }
            />
          ) : (
            <ul className="space-y-2">
              {workspaces.slice(0, 4).map((workspace) => (
                <li
                  key={workspace.uid}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-800/70 bg-slate-900/40 px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm text-slate-100">{workspace.name}</p>
                    <p className="truncate font-mono text-[11px] text-slate-500">
                      {workspace.uid} · v{workspace.version ?? '—'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <StatusPill status={workspace.status} />
                    <span className="text-[11px] text-slate-500">
                      {workspace.daysLeft === null ? 'no expiry' : `${workspace.daysLeft}d`}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Activity" subtitle="Requests and tickets, newest first.">
          {requests.length === 0 && complaints.length === 0 ? (
            <EmptyState title="Nothing yet" body="Requests and support tickets will show up here." />
          ) : (
            <ul className="space-y-2">
              {requests.slice(0, 3).map((request) => (
                <li key={request.id} className="flex items-center justify-between gap-2 text-xs">
                  <span className="min-w-0">
                    <span className="block truncate text-slate-200">Request · {request.name}</span>
                    <span className="block text-[11px] text-slate-500">{when(request.createdAt)}</span>
                  </span>
                  <StatusPill status={request.status} />
                </li>
              ))}
              {complaints.slice(0, 3).map((complaint) => (
                <li key={complaint.id} className="flex items-center justify-between gap-2 text-xs">
                  <span className="min-w-0">
                    <span className="block truncate text-slate-200">Ticket · {complaint.subject}</span>
                    <span className="block text-[11px] text-slate-500">{when(complaint.createdAt)}</span>
                  </span>
                  <StatusPill status={complaint.status} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {user.role === 'admin' && (
        <Card
          title="Administrator tools"
          subtitle="Answer requests, triage tickets and hand out developer budgets."
          actions={
            <Button variant="primary" onClick={() => onNavigate('admin')}>
              Open admin console
            </Button>
          }
        >
          <p className="text-xs text-slate-400">
            Every action goes through the gateway's admin API; ApexKit is never exposed to the browser.
          </p>
        </Card>
      )}
    </div>
  )
}

export function WorkspacesPage({
  workspaces,
  onError,
}: {
  workspaces: MyWorkspace[]
  onError: (message: string) => void
}) {
  const [share, setShare] = useState<{ workspace: MyWorkspace; url: string; qr: string } | null>(null)
  const [status, setStatus] = useState<'all' | MyWorkspace['status']>('all')

  const visible = workspaces.filter((workspace) => status === 'all' || workspace.status === status)

  const openShare = async (workspace: MyWorkspace) => {
    try {
      const response = await fetch(workspace.urls.share)
      if (!response.ok) throw new Error(`share endpoint answered ${response.status}`)
      setShare({ workspace, ...((await response.json()) as { url: string; qr: string }) })
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  const downloadQr = () => {
    if (!share) return
    const blob = new Blob([share.qr], { type: 'image/svg+xml' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `${share.workspace.uid}-qr.svg`
    link.click()
    URL.revokeObjectURL(link.href)
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Workspaces"
        title="Licensed apps"
        body="Each card is a workspace you can install: download the sealed bundle or scan the QR from the dev APK."
        actions={FILTERS(
          [
            { id: 'all', label: 'All' },
            { id: 'active', label: 'Active' },
            { id: 'expired', label: 'Expired' },
            { id: 'revoked', label: 'Revoked' },
          ],
          status,
          setStatus,
        )}
      />

      {workspaces.length === 0 ? (
        <Card>
          <EmptyState
            title="Nothing assigned yet"
            body="Once a workspace is licensed to your account it appears here with its update links."
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {visible.map((workspace) => (
            <article
              key={workspace.uid}
              className="flex flex-col gap-3 rounded-2xl border border-slate-800/80 bg-ink-900/70 p-4 shadow-xl shadow-black/20"
            >
              <header className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold text-slate-100">{workspace.name}</h3>
                  <code className="font-mono text-[11px] text-slate-500">{workspace.uid}</code>
                </div>
                <StatusPill status={workspace.status} />
              </header>
              <p className="line-clamp-2 text-xs text-slate-400">{workspace.description || 'No description provided.'}</p>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                <div>
                  <dt className="text-slate-500">version</dt>
                  <dd className="text-slate-200">{workspace.version ?? 'unpublished'}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">expires</dt>
                  <dd className="text-slate-200">
                    {day(workspace.expiresAt)}
                    {workspace.daysLeft !== null && (
                      <span className={workspace.daysLeft <= 7 ? 'ml-1 text-amber-300' : 'ml-1 text-slate-500'}>
                        {workspace.daysLeft}d
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">size</dt>
                  <dd className="text-slate-200">{bytes(workspace.size)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">plan</dt>
                  <dd className="text-slate-200">{workspace.plan}</dd>
                </div>
              </dl>
              <div className="mt-auto flex flex-wrap gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={workspace.status !== 'active'}
                  onClick={() => {
                    window.location.href = workspace.urls.bin
                  }}
                >
                  <Download size={13} /> Download .bin
                </Button>
                <Button size="sm" onClick={() => void openShare(workspace)} disabled={workspace.status !== 'active'}>
                  <QrCode size={13} /> QR / link
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}

      <Modal
        open={share !== null}
        title={share ? `${share.workspace.name} · import link` : 'Import link'}
        subtitle="Scan from the launcher's dev tools, or paste it into Share link."
        onClose={() => setShare(null)}
        footer={
          <>
            <Button onClick={downloadQr} disabled={!share}>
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
            <div
              className="mx-auto w-full max-w-[240px] rounded-xl bg-white p-3 [&_svg]:h-auto [&_svg]:w-full"
              dangerouslySetInnerHTML={{ __html: share.qr }}
            />
            <CopyRow label="index.json" path={share.workspace.urls.index} />
            <CopyRow label="workspace.bin" path={share.workspace.urls.bin} />
            <p className="text-[11px] text-slate-500">
              The QR encodes the origin this browser used — open the dashboard on the LAN address the handset
              can reach.
            </p>
          </div>
        )}
      </Modal>
    </div>
  )
}

export function RequestsPage({
  api,
  requests,
  reload,
  onError,
  onDone,
}: {
  api: Api
  requests: WorkspaceRequest[]
  reload: () => Promise<void>
  onError: (message: string) => void
  onDone: (message: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [description, setDescription] = useState('')
  const [platform, setPlatform] = useState('android')
  const [status, setStatus] = useState<'all' | RequestStatus>('all')
  const [busy, setBusy] = useState(false)

  const slugify = (value: string) =>
    value
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 49)

  const visible = requests.filter((request) => status === 'all' || request.status === status)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      await api.createRequest({
        name: name.trim(),
        slug: (slug.trim() || slugify(name)).toLowerCase(),
        description: description.trim(),
        platform,
      })
      onDone('Request submitted — an administrator will review it')
      setOpen(false)
      setName('')
      setSlug('')
      setDescription('')
      await reload()
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Requests"
        title="Request a workspace"
        body="Tell us what you need. Approval provisions the app, assigns it to you and starts its licence."
        actions={
          <>
            {FILTERS(
              [
                { id: 'all', label: 'All' },
                { id: 'pending', label: 'Pending' },
                { id: 'approved', label: 'Approved' },
                { id: 'rejected', label: 'Rejected' },
              ],
              status,
              setStatus,
            )}
            <Button variant="primary" onClick={() => setOpen(true)}>
              New request
            </Button>
          </>
        }
      />

      <Card>
        {visible.length === 0 ? (
          <EmptyState
            title={requests.length === 0 ? 'No requests' : 'Nothing in that state'}
            body="Request a workspace and track its review here."
            action={
              requests.length === 0 ? (
                <Button variant="primary" onClick={() => setOpen(true)}>
                  Request a workspace
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-xs">
                <thead className="text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="pb-2 pr-3 font-medium">workspace</th>
                    <th className="pb-2 pr-3 font-medium">slug</th>
                    <th className="pb-2 pr-3 font-medium">platform</th>
                    <th className="pb-2 pr-3 font-medium">status</th>
                    <th className="pb-2 pr-3 font-medium">submitted</th>
                    <th className="pb-2 font-medium">note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {visible.map((request) => (
                    <tr key={request.id}>
                      <td className="py-2.5 pr-3">
                        <span className="block text-slate-100">{request.name}</span>
                        <span className="block text-[11px] text-slate-500">{request.description || '—'}</span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-400">{request.slug}</td>
                      <td className="py-2.5 pr-3 text-slate-300">{request.platform || '—'}</td>
                      <td className="py-2.5 pr-3">
                        <StatusPill status={request.status} />
                      </td>
                      <td className="py-2.5 pr-3 text-slate-400">{when(request.createdAt)}</td>
                      <td className="py-2.5 text-slate-400">{request.adminNote || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="space-y-2 md:hidden">
              {visible.map((request) => (
                <li key={request.id} className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm text-slate-100">{request.name}</span>
                    <StatusPill status={request.status} />
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-slate-500">
                    {request.slug} · {request.platform || '—'} · {when(request.createdAt)}
                  </p>
                  {request.adminNote && <p className="mt-1 text-[11px] text-slate-400">{request.adminNote}</p>}
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>

      <Modal
        open={open}
        title="Request a workspace"
        subtitle="A slug becomes the app uid and the update URL."
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" type="submit" form="request-form" disabled={busy || name.trim().length < 2}>
              {busy ? 'submitting…' : 'Submit request'}
            </Button>
          </>
        }
      >
        <form id="request-form" className="grid grid-cols-1 gap-3 sm:grid-cols-2" onSubmit={submit}>
          <Field label="Workspace name">
            <TextInput value={name} onChange={(event) => setName(event.target.value)} placeholder="Acme POS" required />
          </Field>
          <Field label="Slug" hint="lowercase, dashes; defaults to the name">
            <TextInput
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              placeholder={slugify(name) || 'acme-pos'}
            />
          </Field>
          <Field label="Platform">
            <select
              value={platform}
              onChange={(event) => setPlatform(event.target.value)}
              className="w-full rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5 text-sm text-slate-100 focus:border-violet-500/70 focus:outline-none"
            >
              <option value="android">Android</option>
              <option value="ios">iOS</option>
              <option value="desktop">Desktop</option>
              <option value="web">Web</option>
            </select>
          </Field>
          <Field label="What should it do?" className="sm:col-span-2">
            <TextArea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Catalog, cart and receipts for a two-till shop…"
            />
          </Field>
        </form>
      </Modal>
    </div>
  )
}

export function ComplaintsPage({
  api,
  complaints,
  workspaces,
  reload,
  onError,
  onDone,
}: {
  api: Api
  complaints: Complaint[]
  workspaces: MyWorkspace[]
  reload: () => Promise<void>
  onError: (message: string) => void
  onDone: (message: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [subject, setSubject] = useState('')
  const [message, setMessage] = useState('')
  const [category, setCategory] = useState('bug')
  const [severity, setSeverity] = useState('normal')
  const [appUid, setAppUid] = useState('')
  const [picking, setPicking] = useState(false)
  const [status, setStatus] = useState<'all' | ComplaintStatus>('all')
  const [busy, setBusy] = useState(false)

  const selected = workspaces.find((workspace) => workspace.uid === appUid) ?? null
  const visible = complaints.filter((complaint) => status === 'all' || complaint.status === status)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      await api.createComplaint({
        subject: subject.trim(),
        message: message.trim(),
        category,
        severity,
        ...(appUid ? { appUid } : {}),
      })
      onDone('Ticket created — the team can see it now')
      setOpen(false)
      setSubject('')
      setMessage('')
      setAppUid('')
      await reload()
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Support"
        title="Complaints & tickets"
        body="Report a broken card, an expired licence or a delivery problem. Administrators triage these in the console."
        actions={
          <>
            {FILTERS(
              [
                { id: 'all', label: 'All' },
                { id: 'open', label: 'Open' },
                { id: 'in_progress', label: 'In progress' },
                { id: 'resolved', label: 'Resolved' },
                { id: 'closed', label: 'Closed' },
              ],
              status,
              setStatus,
            )}
            <Button variant="primary" onClick={() => setOpen(true)}>
              New ticket
            </Button>
          </>
        }
      />

      {visible.length === 0 ? (
        <Card>
          <EmptyState
            title={complaints.length === 0 ? 'No tickets' : 'Nothing in that state'}
            body="If something goes wrong, raise it here and it lands in the admin queue."
            action={
              complaints.length === 0 ? (
                <Button variant="primary" onClick={() => setOpen(true)}>
                  Report a problem
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {visible.map((complaint) => (
            <article key={complaint.id} className="rounded-2xl border border-slate-800/80 bg-ink-900/70 p-4">
              <header className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-medium text-slate-100">{complaint.subject}</h3>
                  <p className="text-[11px] text-slate-500">
                    {when(complaint.createdAt)} · {complaint.category}
                    {complaint.appUid ? ` · ${complaint.appUid}` : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge
                    tone={complaint.severity === 'high' ? 'fail' : complaint.severity === 'low' ? 'muted' : 'warn'}
                  >
                    {complaint.severity}
                  </Badge>
                  <StatusPill status={complaint.status} />
                </div>
              </header>
              <p className="mt-2 text-xs leading-relaxed text-slate-300">{complaint.message}</p>
              {complaint.adminNote && (
                <div className="mt-2 rounded-lg border border-violet-500/20 bg-violet-500/10 px-2.5 py-2">
                  <strong className="block text-[11px] uppercase tracking-wider text-violet-200">Team response</strong>
                  <p className="mt-0.5 text-xs text-violet-100/90">{complaint.adminNote}</p>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      <Modal
        open={open}
        title="Report a problem"
        subtitle="The more specific, the faster it gets fixed."
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              type="submit"
              form="complaint-form"
              disabled={busy || subject.trim().length < 3 || message.trim().length < 10}
            >
              {busy ? 'sending…' : 'Create ticket'}
            </Button>
          </>
        }
      >
        <form id="complaint-form" className="grid grid-cols-1 gap-3 sm:grid-cols-2" onSubmit={submit}>
          <Field label="Subject" className="sm:col-span-2">
            <TextInput
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              placeholder="QR scan fails"
              required
            />
          </Field>
          <Field label="Category">
            <select
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              className="w-full rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5 text-sm text-slate-100 focus:border-violet-500/70 focus:outline-none"
            >
              <option value="bug">Bug</option>
              <option value="licence">Licence / expiry</option>
              <option value="delivery">Update delivery</option>
              <option value="billing">Billing</option>
              <option value="other">Other</option>
            </select>
          </Field>
          <Field label="Severity">
            <select
              value={severity}
              onChange={(event) => setSeverity(event.target.value)}
              className="w-full rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5 text-sm text-slate-100 focus:border-violet-500/70 focus:outline-none"
            >
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
            </select>
          </Field>
          <div className="sm:col-span-2">
            <PickerTrigger
              label="Workspace"
              hint="optional — which app is affected"
              valueLabel={selected ? `${selected.name} · ${selected.uid}` : null}
              placeholder="Not specific to one workspace"
              onOpen={() => setPicking(true)}
              onClear={() => setAppUid('')}
            />
          </div>
          <Field label="What happened?" className="sm:col-span-2">
            <TextArea
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="Describe the steps, what you expected and what happened instead."
              required
            />
          </Field>
        </form>
      </Modal>

      <WorkspacePickerModal
        open={picking}
        workspaces={workspaces}
        selectedUid={appUid}
        onClose={() => setPicking(false)}
        onSelect={(workspace) => {
          setAppUid(workspace.uid)
          setPicking(false)
        }}
      />
    </div>
  )
}
