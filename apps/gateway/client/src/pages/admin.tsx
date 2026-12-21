import { useCallback, useEffect, useState } from 'react'
import {
  day,
  when,
  type Api,
  type AppDetail,
  type AppSummary,
  type Complaint,
  type SessionUser,
  type DeveloperQuota,
  type WorkspaceRequest,
} from '../api'
import { UploadCard, VersionsTable, WebhooksPanel } from '../components/panels'
import {
  Badge,
  Button,
  Card,
  CopyRow,
  EmptyState,
  Field,
  Modal,
  Spinner,
  Stat,
  StatusPill,
  Tabs,
} from '../components/ui'
import { PageHeader } from './user'

type Tab = 'apps' | 'requests' | 'complaints' | 'developers'

export function AdminPage({
  api,
  user,
  onError,
  onDone,
}: {
  api: Api
  user: SessionUser
  onError: (message: string) => void
  onDone: (message: string) => void
}) {
  const [tab, setTab] = useState<Tab>('apps')
  const [counts, setCounts] = useState({ apps: 0, requests: 0, complaints: 0, developers: 0 })

  const setCount = (key: keyof typeof counts, value: number) =>
    setCounts((current) => ({ ...current, [key]: value }))

  return (
    <div className="stack">
      <PageHeader
        eyebrow="Administrator"
        title="Gateway console"
        body={`Signed in as ${user.email}. Verify versions, assign licences, triage requests and tickets.`}
      />

      <div className="stat-grid four">
        <Stat label="Apps" value={counts.apps} hint="workspaces in the catalogue" />
        <Stat
          label="Requests"
          value={counts.requests}
          hint="awaiting a decision"
          tone={counts.requests ? 'warn' : undefined}
        />
        <Stat
          label="Tickets"
          value={counts.complaints}
          hint="open or in progress"
          tone={counts.complaints ? 'warn' : undefined}
        />
        <Stat label="Developers" value={counts.developers} hint="workspace owners with a budget" />
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'apps', label: 'Apps' },
          { id: 'requests', label: 'Requests', count: counts.requests },
          { id: 'complaints', label: 'Complaints', count: counts.complaints },
          { id: 'developers', label: 'Developers', count: counts.developers },
        ]}
      />

      {tab === 'apps' && (
        <AppsTab api={api} onError={onError} onDone={onDone} onCount={(n) => setCount('apps', n)} />
      )}
      {tab === 'requests' && (
        <RequestsTab api={api} onError={onError} onDone={onDone} onCount={(n) => setCount('requests', n)} />
      )}
      {tab === 'complaints' && (
        <ComplaintsTab api={api} onError={onError} onDone={onDone} onCount={(n) => setCount('complaints', n)} />
      )}
      {tab === 'developers' && (
        <DevelopersTab api={api} onError={onError} onDone={onDone} onCount={(n) => setCount('developers', n)} />
      )}
    </div>
  )
}

function AppsTab({
  api,
  onError,
  onDone,
  onCount,
}: {
  api: Api
  onError: (message: string) => void
  onDone: (message: string) => void
  onCount: (count: number) => void
}) {
  const [apps, setApps] = useState<AppSummary[]>([])
  const [detail, setDetail] = useState<AppDetail | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [owners, setOwners] = useState<Array<{ id: string; email: string }>>([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const list = await api.listApps()
      setApps(list.apps)
      onCount(list.count)
      setSelected((current) => current ?? list.apps[0]?.uid ?? null)
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [api, onCount, onError])

  const loadDetail = useCallback(
    async (uid: string) => {
      try {
        setDetail(await api.getApp(uid))
      } catch (cause) {
        onError(cause instanceof Error ? cause.message : String(cause))
      }
    },
    [api, onError],
  )

  useEffect(() => {
    void load()
    api
      .developers()
      .then((result) => setOwners(result.developers.map((entry) => ({ id: entry.userId, email: entry.email }))))
      .catch(() => setOwners([]))
  }, [load, api])

  useEffect(() => {
    if (selected) void loadDetail(selected)
    else setDetail(null)
  }, [selected, loadDetail])

  const refresh = async (message?: string) => {
    if (message) onDone(message)
    await load()
    if (selected) await loadDetail(selected)
  }

  return (
    <div className="admin-apps">
      <Card
        title="Workspaces"
        subtitle="Every app in the catalogue, with its licence state."
        actions={
          <>
            <Button variant="ghost" onClick={() => void load()}>
              refresh
            </Button>
            <Button variant="primary" onClick={() => setCreating(true)}>
              new app
            </Button>
          </>
        }
      >
        {loading && apps.length === 0 ? (
          <Spinner label="loading apps…" />
        ) : apps.length === 0 ? (
          <EmptyState title="No apps" body="Create one, or approve a request from the Requests tab." />
        ) : (
          <table className="table clickable">
            <thead>
              <tr>
                <th>Workspace</th>
                <th>Status</th>
                <th>Version</th>
                <th>Owner</th>
                <th>Expires</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {apps.map((app) => (
                <tr
                  key={app.uid}
                  className={selected === app.uid ? 'selected' : ''}
                  onClick={() => setSelected(app.uid)}
                >
                  <td>
                    <strong>{app.name}</strong>
                    <div className="muted small">
                      <code>{app.uid}</code>
                    </div>
                  </td>
                  <td>
                    <StatusPill status={app.status} />
                  </td>
                  <td>{app.version ?? '—'}</td>
                  <td className="muted">{app.ownerEmail ?? 'unassigned'}</td>
                  <td>{day(app.expiresAt)}</td>
                  <td className="muted small">{when(app.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {detail && (
        <>
          <Card
            title={
              <span className="title-with-pill">
                {detail.app.name} <StatusPill status={detail.app.status} />
              </span>
            }
            subtitle={
              <>
                <code>{detail.app.uid}</code>
                {detail.app.manifestId ? ` · manifest ${detail.app.manifestId}` : ''}
                {detail.app.version ? ` · published ${detail.app.version}` : ' · not published'}
              </>
            }
            actions={
              <Button variant="ghost" onClick={() => void loadDetail(detail.app.uid)}>
                reload
              </Button>
            }
          >
            <div className="copy-list">
              <CopyRow label="index.json" path={detail.app.urls.index} />
              <CopyRow label="workspace.bin" path={detail.app.urls.bin} />
              <CopyRow label="share" path={detail.app.urls.share} />
            </div>
          </Card>

          <LicenceCard
            api={api}
            app={detail.app}
            owners={owners}
            onSaved={() => void refresh('licence updated')}
            onError={onError}
          />

          <UploadCard api={api} app={detail} onDone={(m) => void refresh(m)} onError={onError} />
          <VersionsTable api={api} app={detail} onDone={(m) => void refresh(m)} onError={onError} />
          <WebhooksPanel
            api={api}
            app={detail}
            events={[
              'app.created',
              'app.updated',
              'app.deleted',
              'schema.uploaded',
              'schema.verified',
              'schema.rejected',
              'schema.deleted',
            ]}
            onDone={(m) => void refresh(m)}
            onError={onError}
          />
        </>
      )}

      <Modal
        open={creating}
        title="New workspace"
        subtitle="A draft app; upload a bundle to publish it."
        onClose={() => setCreating(false)}
      >
        <NewAppForm
          onCreate={async (input) => {
            try {
              await api.createApp(input)
              setCreating(false)
              await refresh(`app ${input.uid} created`)
            } catch (cause) {
              onError(cause instanceof Error ? cause.message : String(cause))
            }
          }}
        />
      </Modal>
    </div>
  )
}

function NewAppForm({
  onCreate,
}: {
  onCreate: (input: { uid: string; name: string; description: string }) => void
}) {
  const [uid, setUid] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  return (
    <form
      className="form-grid"
      onSubmit={(event) => {
        event.preventDefault()
        onCreate({ uid: uid.trim(), name: name.trim() || uid.trim(), description: description.trim() })
      }}
    >
      <Field label="uid" hint="lowercase, dashes; becomes the update URL">
        <input value={uid} onChange={(event) => setUid(event.target.value)} placeholder="acme-pos" required />
      </Field>
      <Field label="Name">
        <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Acme POS" />
      </Field>
      <Field label="Description" className="span-2">
        <textarea rows={3} value={description} onChange={(event) => setDescription(event.target.value)} />
      </Field>
      <div className="span-2 row-end">
        <Button variant="primary" type="submit" disabled={!uid.trim()}>
          create app
        </Button>
      </div>
    </form>
  )
}

function LicenceCard({
  api,
  app,
  owners,
  onSaved,
  onError,
}: {
  api: Api
  app: AppSummary
  owners: Array<{ id: string; email: string }>
  onSaved: () => void
  onError: (message: string) => void
}) {
  const [ownerEmail, setOwnerEmail] = useState(app.ownerEmail ?? '')
  const [expiresAt, setExpiresAt] = useState(app.expiresAt ? app.expiresAt.slice(0, 10) : '')
  const [plan, setPlan] = useState(app.plan)
  const [revoked, setRevoked] = useState(app.revoked)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setOwnerEmail(app.ownerEmail ?? '')
    setExpiresAt(app.expiresAt ? app.expiresAt.slice(0, 10) : '')
    setPlan(app.plan)
    setRevoked(app.revoked)
  }, [app])

  const save = async (patch: Parameters<Api['setLicense']>[1]) => {
    setBusy(true)
    try {
      await api.setLicense(app.uid, patch)
      onSaved()
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="Licence" subtitle="Who owns it, when it expires and whether it is served at all.">
      <div className="form-grid">
        <Field label="Owner email" hint="assigning a workspace to a signed-in account">
          <input
            list="gateway-users"
            value={ownerEmail}
            onChange={(event) => setOwnerEmail(event.target.value)}
            placeholder="owner@company.com"
          />
          <datalist id="gateway-users">
            {owners.map((owner) => (
              <option key={owner.email} value={owner.email} />
            ))}
          </datalist>
        </Field>
        <Field label="Expires" hint="a date; empty means no expiry">
          <input type="date" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} />
        </Field>
        <Field label="Plan">
          <input value={plan} onChange={(event) => setPlan(event.target.value)} placeholder="standard" />
        </Field>
        <Field label="Revoked" hint="a kill switch, independent of the date">
          <label className="switch">
            <input type="checkbox" checked={revoked} onChange={(event) => setRevoked(event.target.checked)} />
            <span>{revoked ? 'not served' : 'served'}</span>
          </label>
        </Field>
      </div>
      <div className="row">
        <Button
          variant="primary"
          disabled={busy}
          onClick={() =>
            void save({
              ownerEmail: ownerEmail.trim() || null,
              ownerId: owners.find((owner) => owner.email === ownerEmail.trim())?.id || null,
              expiresAt: expiresAt || null,
              plan: plan.trim() || 'standard',
              revoked,
            })
          }
        >
          {busy ? 'saving…' : 'Save licence'}
        </Button>
        <Button variant="ghost" onClick={() => void save({ expiresAt: null })} disabled={busy}>
          clear expiry
        </Button>
        <Button variant="danger" onClick={() => void save({ revoked: true })} disabled={busy || app.revoked}>
          revoke
        </Button>
        <Button variant="ghost" onClick={() => void save({ revoked: false })} disabled={busy || !app.revoked}>
          restore
        </Button>
      </div>
      <p className="muted small">
        Serving checks run on every request: an expired workspace answers <code>410</code>, a revoked one{' '}
        <code>403</code>, and the catalogue skips both.
      </p>
    </Card>
  )
}

function RequestsTab({
  api,
  onError,
  onDone,
  onCount,
}: {
  api: Api
  onError: (message: string) => void
  onDone: (message: string) => void
  onCount: (count: number) => void
}) {
  const [requests, setRequests] = useState<WorkspaceRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [decision, setDecision] = useState<{
    request: WorkspaceRequest
    status: 'approved' | 'rejected'
  } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const result = await api.adminRequests()
      setRequests(result.requests)
      onCount(result.requests.filter((request) => request.status === 'pending').length)
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [api, onCount, onError])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <Card
      title="Workspace requests"
      subtitle="Approving provisions the app, assigns it to the requester and starts a 30-day licence."
      actions={
        <Button variant="ghost" onClick={() => void load()}>
          refresh
        </Button>
      }
    >
      {loading && requests.length === 0 ? (
        <Spinner />
      ) : requests.length === 0 ? (
        <EmptyState title="No requests" body="Nothing is waiting for a decision." />
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Requester</th>
              <th>Workspace</th>
              <th>Status</th>
              <th>Submitted</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {requests.map((request) => (
              <tr key={request.id}>
                <td>
                  <strong>{request.email}</strong>
                  <div className="muted small">{request.platform}</div>
                </td>
                <td>
                  {request.name} <code className="small">{request.slug}</code>
                  <div className="muted small">{request.description || '—'}</div>
                </td>
                <td>
                  <StatusPill status={request.status} />
                  {request.adminNote && <div className="muted small">{request.adminNote}</div>}
                </td>
                <td className="muted small">{when(request.createdAt)}</td>
                <td className="right">
                  {request.status === 'pending' && (
                    <div className="row">
                      <Button variant="primary" onClick={() => setDecision({ request, status: 'approved' })}>
                        approve
                      </Button>
                      <Button variant="danger" onClick={() => setDecision({ request, status: 'rejected' })}>
                        reject
                      </Button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <DecisionModal
        api={api}
        decision={decision}
        onClose={() => setDecision(null)}
        onDone={(message) => {
          setDecision(null)
          onDone(message)
          void load()
        }}
        onError={onError}
      />
    </Card>
  )
}

function DecisionModal({
  api,
  decision,
  onClose,
  onDone,
  onError,
}: {
  api: Api
  decision: { request: WorkspaceRequest; status: 'approved' | 'rejected' } | null
  onClose: () => void
  onDone: (message: string) => void
  onError: (message: string) => void
}) {
  const [note, setNote] = useState('')
  const [expiresAt, setExpiresAt] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setNote('')
    setExpiresAt('')
  }, [decision])

  const submit = async () => {
    if (!decision) return
    setBusy(true)
    try {
      await api.decideRequest(decision.request.id, {
        status: decision.status,
        note,
        ...(decision.status === 'approved' && expiresAt ? { expiresAt } : {}),
      })
      onDone(decision.status === 'approved' ? 'request approved and app provisioned' : 'request rejected')
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={decision !== null}
      title={decision?.status === 'approved' ? 'Approve request' : 'Reject request'}
      subtitle={decision ? `${decision.request.name} · ${decision.request.email}` : undefined}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            cancel
          </Button>
          <Button
            variant={decision?.status === 'approved' ? 'primary' : 'danger'}
            onClick={() => void submit()}
            disabled={busy}
          >
            {busy ? 'working…' : decision?.status === 'approved' ? 'approve & provision' : 'reject'}
          </Button>
        </>
      }
    >
      <div className="form-grid">
        {decision?.status === 'approved' && (
          <Field label="Licence expiry" hint="empty = 30 days from today">
            <input type="date" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} />
          </Field>
        )}
        <Field label="Note to the requester" className="span-2">
          <textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}

function ComplaintsTab({
  api,
  onError,
  onDone,
  onCount,
}: {
  api: Api
  onError: (message: string) => void
  onDone: (message: string) => void
  onCount: (count: number) => void
}) {
  const [complaints, setComplaints] = useState<Complaint[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<Complaint | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const result = await api.adminComplaints()
      setComplaints(result.complaints)
      onCount(
        result.complaints.filter((entry) => entry.status === 'open' || entry.status === 'in_progress').length,
      )
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [api, onCount, onError])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <Card
      title="Complaints"
      subtitle="Every ticket raised from a dashboard, newest first."
      actions={
        <Button variant="ghost" onClick={() => void load()}>
          refresh
        </Button>
      }
    >
      {loading && complaints.length === 0 ? (
        <Spinner />
      ) : complaints.length === 0 ? (
        <EmptyState title="No tickets" body="Nothing has been reported." />
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Subject</th>
              <th>From</th>
              <th>Severity</th>
              <th>Status</th>
              <th>Raised</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {complaints.map((complaint) => (
              <tr key={complaint.id}>
                <td>
                  <strong>{complaint.subject}</strong>
                  <div className="muted small clamp">{complaint.message}</div>
                </td>
                <td className="muted small">
                  {complaint.email}
                  {complaint.appUid ? <div>{complaint.appUid}</div> : null}
                </td>
                <td>
                  <Badge
                    tone={
                      complaint.severity === 'high' ? 'fail' : complaint.severity === 'low' ? 'muted' : 'warn'
                    }
                  >
                    {complaint.severity}
                  </Badge>
                </td>
                <td>
                  <StatusPill status={complaint.status} />
                </td>
                <td className="muted small">{when(complaint.createdAt)}</td>
                <td className="right">
                  <Button onClick={() => setEditing(complaint)}>triage</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <TriageModal
        api={api}
        complaint={editing}
        onClose={() => setEditing(null)}
        onDone={(message) => {
          setEditing(null)
          onDone(message)
          void load()
        }}
        onError={onError}
      />
    </Card>
  )
}

function TriageModal({
  api,
  complaint,
  onClose,
  onDone,
  onError,
}: {
  api: Api
  complaint: Complaint | null
  onClose: () => void
  onDone: (message: string) => void
  onError: (message: string) => void
}) {
  const [status, setStatus] = useState('open')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setStatus(complaint?.status ?? 'open')
    setNote(complaint?.adminNote ?? '')
  }, [complaint])

  const submit = async () => {
    if (!complaint) return
    setBusy(true)
    try {
      await api.updateComplaint(complaint.id, { status, note })
      onDone('ticket updated')
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={complaint !== null}
      title={complaint?.subject ?? 'Ticket'}
      subtitle={complaint ? `${complaint.email} · ${complaint.category} · ${complaint.severity}` : undefined}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            cancel
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={busy}>
            {busy ? 'saving…' : 'save'}
          </Button>
        </>
      }
    >
      <div className="ticket-body">
        <p>{complaint?.message}</p>
        <div className="form-grid">
          <Field label="Status">
            <select value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="open">Open</option>
              <option value="in_progress">In progress</option>
              <option value="resolved">Resolved</option>
              <option value="closed">Closed</option>
            </select>
          </Field>
          <Field label="Response" className="span-2">
            <textarea rows={4} value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
        </div>
      </div>
    </Modal>
  )
}

function DevelopersTab({
  api,
  onError,
  onDone,
  onCount,
}: {
  api: Api
  onError: (message: string) => void
  onDone: (message: string) => void
  onCount: (count: number) => void
}) {
  const [developers, setDevelopers] = useState<DeveloperQuota[]>([])
  const [loading, setLoading] = useState(true)
  const [email, setEmail] = useState('')
  const [credits, setCredits] = useState('30')
  const [maxWorkspaces, setMaxWorkspaces] = useState('3')
  const [maxLicenceDays, setMaxLicenceDays] = useState('30')
  const [busy, setBusy] = useState(false)
  const [missing, setMissing] = useState(false)

  const load = useCallback(() => {
    setLoading(true)
    api
      .developers()
      .then((result) => {
        setDevelopers(result.developers)
        onCount(result.count)
      })
      .catch((cause) => {
        // v1 has no developer budgets: say so instead of shouting a 404.
        if (cause instanceof Error && /unknown route|404/i.test(cause.message)) {
          setMissing(true)
          onCount(0)
          return
        }
        onError(cause instanceof Error ? cause.message : String(cause))
      })
      .finally(() => setLoading(false))
  }, [api, onCount, onError])

  useEffect(load, [load])

  const create = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      await api.createDeveloper({
        email: email.trim(),
        credits: Number(credits),
        maxWorkspaces: Number(maxWorkspaces),
        maxLicenceDays: Number(maxLicenceDays),
      })
      onDone(`${email.trim()} can now publish ${maxWorkspaces} workspace(s) on ${credits} licence-day(s)`)
      setEmail('')
      load()
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const adjust = async (developer: DeveloperQuota, patch: { credits?: number; active?: boolean }) => {
    try {
      await api.updateDeveloper(developer.id, patch)
      load()
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  if (missing) {
    return (
      <Card title="Developer budgets" subtitle="Available on the v2 gateway.">
        <p className="muted small">
          This gateway generation does not carry developer budgets. Deploy v2 to assign licence-days
          and workspace limits.
        </p>
      </Card>
    )
  }

  return (
    <div className="stack">
      <Card
        title="Assign a budget"
        subtitle="Accounts are ApexKit's. Create the account there, then say what it may publish."
      >
        <form className="row" onSubmit={create}>
          <Field label="Account email">
            <input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="dev@company.com" />
          </Field>
          <Field label="Licence-days" hint="the developer's spend across all workspaces">
            <input value={credits} onChange={(event) => setCredits(event.target.value)} inputMode="numeric" />
          </Field>
          <Field label="Workspaces">
            <input value={maxWorkspaces} onChange={(event) => setMaxWorkspaces(event.target.value)} inputMode="numeric" />
          </Field>
          <Field label="Max days / workspace">
            <input value={maxLicenceDays} onChange={(event) => setMaxLicenceDays(event.target.value)} inputMode="numeric" />
          </Field>
          <Button variant="primary" type="submit" disabled={busy || !email.trim()}>
            {busy ? 'saving…' : 'Assign'}
          </Button>
        </form>
      </Card>

      <Card title="Developers" subtitle="Each row is one ApexKit account and what it may spend.">
        {loading ? (
          <Spinner />
        ) : developers.length === 0 ? (
          <EmptyState title="No developers yet" body="Assign a budget to an ApexKit account above." />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Workspaces</th>
                <th>Licence-days left</th>
                <th>Max / workspace</th>
                <th>State</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {developers.map((developer) => (
                <tr key={developer.id}>
                  <td>
                    <strong>{developer.email}</strong>
                    <div className="muted small">#{developer.id}</div>
                  </td>
                  <td>
                    {developer.usedWorkspaces} / {developer.maxWorkspaces || '∞'}
                  </td>
                  <td>{developer.credits}</td>
                  <td>{developer.maxLicenceDays || '∞'}</td>
                  <td>
                    <Badge tone={developer.active ? 'accent' : 'muted'}>
                      {developer.active ? 'active' : 'suspended'}
                    </Badge>
                  </td>
                  <td className="row">
                    <Button onClick={() => adjust(developer, { credits: developer.credits + 30 })}>+30 days</Button>
                    <Button onClick={() => adjust(developer, { active: !developer.active })}>
                      {developer.active ? 'Suspend' : 'Restore'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  )
}
