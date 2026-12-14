import { useMemo, useState } from 'react'
import {
  bytes,
  day,
  when,
  type Api,
  type Complaint,
  type MyWorkspace,
  type Overview,
  type SessionUser,
  type WorkspaceRequest,
} from '../api'
import { Badge, Button, Card, CopyRow, EmptyState, Field, Modal, Stat, StatusPill } from '../components/ui'

export function PageHeader({
  eyebrow,
  title,
  body,
  actions,
}: {
  eyebrow: string
  title: string
  body: string
  actions?: React.ReactNode
}) {
  return (
    <header className="page-head">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{body}</p>
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  )
}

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
    <div className="stack">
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

      <div className="stat-grid">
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
        <Stat label="Role" value={user.role === 'admin' ? 'Administrator' : 'Client'} hint={user.email} />
      </div>

      <div className="two-col">
        <Card
          title="Your workspaces"
          subtitle="Status, version and how long the licence has left."
          actions={
            <Button variant="ghost" onClick={() => onNavigate('workspaces')}>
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
            <ul className="mini-list">
              {workspaces.slice(0, 4).map((workspace) => (
                <li key={workspace.uid}>
                  <div>
                    <strong>{workspace.name}</strong>
                    <span className="muted">
                      <code>{workspace.uid}</code> · v{workspace.version ?? '—'}
                    </span>
                  </div>
                  <div className="mini-meta">
                    <StatusPill status={workspace.status} />
                    <span className="muted">
                      {workspace.daysLeft === null ? 'no expiry' : `${workspace.daysLeft}d left`}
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
            <ul className="timeline">
              {requests.slice(0, 3).map((request) => (
                <li key={request.id}>
                  <span className="timeline-dot" />
                  <div>
                    <strong>Request · {request.name}</strong>
                    <span className="muted">
                      {when(request.createdAt)} · <StatusPill status={request.status} />
                    </span>
                  </div>
                </li>
              ))}
              {complaints.slice(0, 3).map((complaint) => (
                <li key={complaint.id}>
                  <span className="timeline-dot" />
                  <div>
                    <strong>Ticket · {complaint.subject}</strong>
                    <span className="muted">
                      {when(complaint.createdAt)} · <StatusPill status={complaint.status} />
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {user.role === 'admin' && (
        <Card
          title="Administrator tools"
          subtitle="Verify versions, assign licences, answer requests and complaints."
          actions={
            <Button variant="primary" onClick={() => onNavigate('admin')}>
              Open admin console
            </Button>
          }
        >
          <p className="muted">
            You are an administrator for this deployment, so the console is one click away. Nothing here
            exposes ApexKit directly: every action goes through the gateway's admin API.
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

  const openShare = async (workspace: MyWorkspace) => {
    try {
      const response = await fetch(workspace.urls.share)
      if (!response.ok) throw new Error(`share endpoint answered ${response.status}`)
      const body = (await response.json()) as { url: string; qr: string }
      setShare({ workspace, ...body })
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Workspaces"
        title="Your workspaces"
        body="Each card is a licensed workspace. Download the encrypted bundle or scan the QR from the dev APK."
      />

      {workspaces.length === 0 ? (
        <Card>
          <EmptyState
            title="Nothing assigned yet"
            body="Once an administrator approves a request, the workspace appears here with its update links."
          />
        </Card>
      ) : (
        <div className="workspace-grid">
          {workspaces.map((workspace) => (
            <article key={workspace.uid} className={`workspace ${workspace.status}`}>
              <header>
                <div>
                  <h3>{workspace.name}</h3>
                  <code>{workspace.uid}</code>
                </div>
                <StatusPill status={workspace.status} />
              </header>
              <p className="muted">{workspace.description || 'No description provided.'}</p>
              <dl className="meta-grid">
                <div>
                  <dt>Version</dt>
                  <dd>{workspace.version ?? 'unpublished'}</dd>
                </div>
                <div>
                  <dt>Expires</dt>
                  <dd>
                    {day(workspace.expiresAt)}
                    {workspace.daysLeft !== null && (
                      <span className={`days ${workspace.daysLeft <= 7 ? 'warn' : ''}`}>
                        {workspace.daysLeft}d
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Size</dt>
                  <dd>{bytes(workspace.size)}</dd>
                </div>
                <div>
                  <dt>Plan</dt>
                  <dd>{workspace.plan}</dd>
                </div>
              </dl>
              <div className="workspace-actions">
                <Button
                  variant="primary"
                  disabled={workspace.status !== 'active'}
                  onClick={() => {
                    window.location.href = workspace.urls.bin
                  }}
                >
                  Download .bin
                </Button>
                <Button onClick={() => void openShare(workspace)} disabled={workspace.status !== 'active'}>
                  QR / link
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}

      <Modal
        open={share !== null}
        title={share ? `${share.workspace.name} · import link` : 'Import link'}
        subtitle="Scan this from the launcher's dev tools, or paste it into Share link."
        onClose={() => setShare(null)}
      >
        {share && (
          <div className="qr-panel">
            <div className="qr" dangerouslySetInnerHTML={{ __html: share.qr }} />
            <div className="qr-meta">
              <CopyRow label="index.json" path={share.workspace.urls.index} />
              <CopyRow label="workspace.bin" path={share.workspace.urls.bin} />
              <p className="muted">
                The QR encodes the gateway origin the browser used — open this dashboard on the LAN
                address the handset can reach.
              </p>
            </div>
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
  const [busy, setBusy] = useState(false)

  const slugify = (value: string) =>
    value
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 49)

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
    <div className="stack">
      <PageHeader
        eyebrow="Requests"
        title="Request a workspace"
        body="Tell us what you need. Approval provisions the app, assigns it to you and starts its licence."
        actions={
          <Button variant="primary" onClick={() => setOpen(true)}>
            New request
          </Button>
        }
      />

      <Card>
        {requests.length === 0 ? (
          <EmptyState
            title="No requests"
            body="Request a workspace and track its review here."
            action={
              <Button variant="primary" onClick={() => setOpen(true)}>
                Request a workspace
              </Button>
            }
          />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Workspace</th>
                <th>Slug</th>
                <th>Platform</th>
                <th>Status</th>
                <th>Submitted</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {requests.map((request) => (
                <tr key={request.id}>
                  <td>
                    <strong>{request.name}</strong>
                    <div className="muted small">{request.description || '—'}</div>
                  </td>
                  <td>
                    <code>{request.slug}</code>
                  </td>
                  <td>{request.platform || '—'}</td>
                  <td>
                    <StatusPill status={request.status} />
                  </td>
                  <td>{when(request.createdAt)}</td>
                  <td className="muted">{request.adminNote || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Modal
        open={open}
        title="Request a workspace"
        subtitle="A slug becomes the app uid and the update URL."
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              type="submit"
              form="request-form"
              disabled={busy || name.trim().length < 2}
            >
              {busy ? 'submitting…' : 'Submit request'}
            </Button>
          </>
        }
      >
        <form id="request-form" className="form-grid" onSubmit={submit}>
          <Field label="Workspace name">
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Acme POS"
              required
            />
          </Field>
          <Field label="Slug" hint="lowercase, dashes; defaults to the name">
            <input
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              placeholder={slugify(name) || 'acme-pos'}
            />
          </Field>
          <Field label="Platform">
            <select value={platform} onChange={(event) => setPlatform(event.target.value)}>
              <option value="android">Android</option>
              <option value="ios">iOS</option>
              <option value="desktop">Desktop</option>
              <option value="web">Web</option>
            </select>
          </Field>
          <Field label="What should it do?" className="span-2">
            <textarea
              rows={4}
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
  const [busy, setBusy] = useState(false)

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
      await reload()
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Support"
        title="Complaints & tickets"
        body="Report a broken card, an expired licence or a delivery problem. Administrators triage these in the console."
        actions={
          <Button variant="primary" onClick={() => setOpen(true)}>
            New ticket
          </Button>
        }
      />

      {complaints.length === 0 ? (
        <Card>
          <EmptyState
            title="No tickets"
            body="Nothing has gone wrong yet. If something does, raise it here and it lands in the admin queue."
            action={
              <Button variant="primary" onClick={() => setOpen(true)}>
                Report a problem
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="ticket-list">
          {complaints.map((complaint) => (
            <article key={complaint.id} className="ticket">
              <header>
                <div>
                  <h3>{complaint.subject}</h3>
                  <span className="muted small">
                    {when(complaint.createdAt)} · {complaint.category}
                    {complaint.appUid ? ` · ${complaint.appUid}` : ''}
                  </span>
                </div>
                <div className="ticket-badges">
                  <Badge
                    tone={
                      complaint.severity === 'high' ? 'fail' : complaint.severity === 'low' ? 'muted' : 'warn'
                    }
                  >
                    {complaint.severity}
                  </Badge>
                  <StatusPill status={complaint.status} />
                </div>
              </header>
              <p>{complaint.message}</p>
              {complaint.adminNote && (
                <div className="admin-note">
                  <strong>Team response</strong>
                  <p>{complaint.adminNote}</p>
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
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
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
        <form id="complaint-form" className="form-grid" onSubmit={submit}>
          <Field label="Subject" className="span-2">
            <input
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              placeholder="QR scan fails"
              required
            />
          </Field>
          <Field label="Category">
            <select value={category} onChange={(event) => setCategory(event.target.value)}>
              <option value="bug">Bug</option>
              <option value="licence">Licence / expiry</option>
              <option value="delivery">Update delivery</option>
              <option value="billing">Billing</option>
              <option value="other">Other</option>
            </select>
          </Field>
          <Field label="Severity">
            <select value={severity} onChange={(event) => setSeverity(event.target.value)}>
              <option value="low">Low</option>
              <option value="normal">Normal</option>
              <option value="high">High</option>
            </select>
          </Field>
          <Field label="Workspace" hint="optional" className="span-2">
            <select value={appUid} onChange={(event) => setAppUid(event.target.value)}>
              <option value="">— not specific to one workspace —</option>
              {workspaces.map((workspace) => (
                <option key={workspace.uid} value={workspace.uid}>
                  {workspace.name} ({workspace.uid})
                </option>
              ))}
            </select>
          </Field>
          <Field label="What happened?" className="span-2">
            <textarea
              rows={5}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="Describe the steps, what you expected and what happened instead."
              required
            />
          </Field>
        </form>
      </Modal>
    </div>
  )
}
