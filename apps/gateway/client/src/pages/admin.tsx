import { useCallback, useEffect, useState } from 'react'
import { Pencil, Plus, RefreshCw, UserPlus } from 'lucide-react'
import {
  when,
  type Api,
  type Complaint,
  type ComplaintStatus,
  type DeveloperQuota,
  type RequestStatus,
  type SessionUser,
  type UserRecord,
  type WorkspaceRequest,
} from '../api'
import { UserPickerModal } from '../components/EntityPickerModal'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Meter,
  Modal,
  Spinner,
  Stat,
  StatusPill,
  Tabs,
  TextArea,
  TextInput,
} from '../components/ui'
import { PageHeader } from './user'

type Tab = 'requests' | 'complaints' | 'developers'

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
  const [tab, setTab] = useState<Tab>('requests')
  const [counts, setCounts] = useState({ requests: 0, complaints: 0, developers: 0 })

  // Stable per-tab reporters: a fresh closure here restarts each tab's loader effect on every
  // render, which left the requests table spinning forever.
  const reportRequests = useCallback((value: number) => setCounts((c) => ({ ...c, requests: value })), [])
  const reportComplaints = useCallback((value: number) => setCounts((c) => ({ ...c, complaints: value })), [])
  const reportDevelopers = useCallback((value: number) => setCounts((c) => ({ ...c, developers: value })), [])

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Administrator"
        title="Gateway console"
        body={`Signed in as ${user.email}. Triage requests and tickets, and hand out the budgets developers publish against.`}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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

      <Tabs<Tab>
        tabs={[
          { id: 'requests', label: 'Requests', count: counts.requests },
          { id: 'complaints', label: 'Tickets', count: counts.complaints },
          { id: 'developers', label: 'Developers', count: counts.developers },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === 'requests' && (
        <RequestsTab api={api} onError={onError} onDone={onDone} onCount={reportRequests} />
      )}
      {tab === 'complaints' && (
        <ComplaintsTab api={api} onError={onError} onDone={onDone} onCount={reportComplaints} />
      )}
      {tab === 'developers' && (
        <DevelopersTab api={api} onError={onError} onDone={onDone} onCount={reportDevelopers} />
      )}
    </div>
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
  const [filter, setFilter] = useState<'all' | RequestStatus>('all')
  const [decision, setDecision] = useState<{ request: WorkspaceRequest; status: 'approved' | 'rejected' } | null>(
    null,
  )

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

  const visible = requests.filter((request) => filter === 'all' || request.status === filter)

  return (
    <Card
      title="Workspace requests"
      subtitle="Approving provisions the app, assigns it to the requester and starts its licence."
      actions={
        <>
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value as 'all' | RequestStatus)}
            className="rounded-lg border border-slate-800 bg-slate-900/70 px-2 py-1.5 text-xs text-slate-300"
          >
            <option value="all">All</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>
          <Button size="sm" variant="ghost" onClick={() => void load()} aria-label="refresh requests">
            <RefreshCw size={13} />
          </Button>
        </>
      }
    >
      {loading && requests.length === 0 ? (
        <Spinner />
      ) : visible.length === 0 ? (
        <EmptyState title="No requests" body="Nothing is waiting for a decision." />
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="pb-2 pr-3 font-medium">requester</th>
                  <th className="pb-2 pr-3 font-medium">workspace</th>
                  <th className="pb-2 pr-3 font-medium">status</th>
                  <th className="pb-2 pr-3 font-medium">submitted</th>
                  <th className="pb-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {visible.map((request) => (
                  <tr key={request.id}>
                    <td className="py-2.5 pr-3">
                      <span className="block text-slate-100">{request.email}</span>
                      <span className="block text-[11px] text-slate-500">{request.platform}</span>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="block text-slate-100">
                        {request.name} <code className="font-mono text-[11px] text-slate-500">{request.slug}</code>
                      </span>
                      <span className="block max-w-64 truncate text-[11px] text-slate-500">
                        {request.description || '—'}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      <StatusPill status={request.status} />
                      {request.adminNote && (
                        <span className="mt-0.5 block max-w-40 truncate text-[11px] text-slate-500">
                          {request.adminNote}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-400">{when(request.createdAt)}</td>
                    <td className="py-2.5">
                      {request.status === 'pending' && (
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="primary" onClick={() => setDecision({ request, status: 'approved' })}>
                            approve
                          </Button>
                          <Button size="sm" variant="danger" onClick={() => setDecision({ request, status: 'rejected' })}>
                            reject
                          </Button>
                        </div>
                      )}
                    </td>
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
                <p className="mt-1 text-[11px] text-slate-500">
                  {request.email} · {request.slug} · {when(request.createdAt)}
                </p>
                {request.status === 'pending' && (
                  <div className="mt-2 flex gap-1">
                    <Button size="sm" variant="primary" onClick={() => setDecision({ request, status: 'approved' })}>
                      approve
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => setDecision({ request, status: 'rejected' })}>
                      reject
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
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
          <Button onClick={onClose}>cancel</Button>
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
      <div className="space-y-3">
        {decision?.status === 'approved' && (
          <Field label="Licence expiry" hint="empty = 30 days from today">
            <input
              type="date"
              value={expiresAt}
              onChange={(event) => setExpiresAt(event.target.value)}
              className="w-full rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5 text-sm text-slate-100 focus:border-violet-500/70 focus:outline-none"
            />
          </Field>
        )}
        <Field label="Note to the requester">
          <TextArea value={note} onChange={(event) => setNote(event.target.value)} />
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
  const [filter, setFilter] = useState<'all' | ComplaintStatus>('all')
  const [editing, setEditing] = useState<Complaint | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const result = await api.adminComplaints()
      setComplaints(result.complaints)
      onCount(result.complaints.filter((entry) => entry.status === 'open' || entry.status === 'in_progress').length)
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [api, onCount, onError])

  useEffect(() => {
    void load()
  }, [load])

  const visible = complaints.filter((complaint) => filter === 'all' || complaint.status === filter)

  return (
    <Card
      title="Tickets"
      subtitle="Every ticket raised from a dashboard, newest first."
      actions={
        <>
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value as 'all' | ComplaintStatus)}
            className="rounded-lg border border-slate-800 bg-slate-900/70 px-2 py-1.5 text-xs text-slate-300"
          >
            <option value="all">All</option>
            <option value="open">Open</option>
            <option value="in_progress">In progress</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
          </select>
          <Button size="sm" variant="ghost" onClick={() => void load()} aria-label="refresh tickets">
            <RefreshCw size={13} />
          </Button>
        </>
      }
    >
      {loading && complaints.length === 0 ? (
        <Spinner />
      ) : visible.length === 0 ? (
        <EmptyState title="No tickets" body="Nothing has been reported." />
      ) : (
        <ul className="space-y-2">
          {visible.map((complaint) => (
            <li key={complaint.id} className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm text-slate-100">{complaint.subject}</p>
                  <p className="text-[11px] text-slate-500">
                    {complaint.email}
                    {complaint.appUid ? ` · ${complaint.appUid}` : ''} · {when(complaint.createdAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge tone={complaint.severity === 'high' ? 'fail' : complaint.severity === 'low' ? 'muted' : 'warn'}>
                    {complaint.severity}
                  </Badge>
                  <StatusPill status={complaint.status} />
                </div>
              </div>
              <p className="mt-1.5 line-clamp-2 text-xs text-slate-400">{complaint.message}</p>
              <div className="mt-2">
                <Button size="sm" onClick={() => setEditing(complaint)}>
                  triage
                </Button>
              </div>
            </li>
          ))}
        </ul>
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

  return (
    <Modal
      open={complaint !== null}
      title={complaint?.subject ?? 'Ticket'}
      subtitle={complaint ? `${complaint.email} · ${complaint.category} · ${complaint.severity}` : undefined}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>cancel</Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={async () => {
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
            }}
          >
            {busy ? 'saving…' : 'save'}
          </Button>
        </>
      }
    >
      <p className="mb-3 rounded-xl border border-slate-800 bg-slate-900/50 p-3 text-xs leading-relaxed text-slate-300">
        {complaint?.message}
      </p>
      <div className="space-y-3">
        <Field label="Status">
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            className="w-full rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5 text-sm text-slate-100 focus:border-violet-500/70 focus:outline-none"
          >
            <option value="open">Open</option>
            <option value="in_progress">In progress</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
          </select>
        </Field>
        <Field label="Response">
          <TextArea value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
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
  const [users, setUsers] = useState<UserRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [missing, setMissing] = useState(false)
  const [picking, setPicking] = useState(false)
  const [assigning, setAssigning] = useState<UserRecord | null>(null)
  const [editing, setEditing] = useState<DeveloperQuota | null>(null)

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

  const openPicker = async () => {
    setPicking(true)
    try {
      setUsers((await api.adminUsers()).users)
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  if (missing) {
    return (
      <Card title="Developer budgets" subtitle="Available on the v2 gateway.">
        <p className="text-xs text-slate-400">
          This gateway generation does not carry developer budgets. Deploy v2 to assign licence-days and workspace
          limits.
        </p>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <Card
        title="Assign a budget"
        subtitle="Accounts are ApexKit's. Pick one and say what it may publish."
        actions={
          <Button variant="primary" size="sm" onClick={() => void openPicker()}>
            <UserPlus size={13} /> Select account
          </Button>
        }
      >
        <p className="text-xs text-slate-400">
          A budget is licence-days, a workspace count and a per-workspace cap. Every day a workspace is licensed
          for is drawn from the pool.
        </p>
      </Card>

      <Card title="Developers" subtitle="Each row is one ApexKit account and what it may spend.">
        {loading && developers.length === 0 ? (
          <Spinner />
        ) : developers.length === 0 ? (
          <EmptyState
            title="No developers yet"
            body="Assign a budget to an ApexKit account to let it publish workspaces."
            action={
              <Button variant="primary" onClick={() => void openPicker()}>
                <UserPlus size={14} /> Select account
              </Button>
            }
          />
        ) : (
          <ul className="space-y-2">
            {developers.map((developer) => (
              <li key={developer.id} className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-slate-100">{developer.email}</p>
                    <p className="font-mono text-[11px] text-slate-500">
                      #{developer.id}
                      {developer.userId ? ` · apex #${developer.userId}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={developer.active ? 'accent' : 'muted'}>
                      {developer.active ? 'active' : 'suspended'}
                    </Badge>
                    <Button size="sm" onClick={() => setEditing(developer)} aria-label={`edit ${developer.email}`}>
                      <Pencil size={12} /> edit
                    </Button>
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <Meter
                    used={developer.usedWorkspaces}
                    max={developer.maxWorkspaces}
                    label="workspaces"
                    tone={
                      developer.maxWorkspaces > 0 && developer.usedWorkspaces >= developer.maxWorkspaces
                        ? 'fail'
                        : 'accent'
                    }
                  />
                  <div className="flex items-baseline justify-between text-[11px] text-slate-400">
                    <span>
                      licence-days left <strong className="text-slate-200">{developer.credits}</strong>
                    </span>
                    <span>{developer.maxLicenceDays > 0 ? `${developer.maxLicenceDays}d / workspace` : 'no cap'}</span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <UserPickerModal
        open={picking}
        users={users}
        selectedEmail={null}
        excludedEmails={developers.map((developer) => developer.email)}
        onClose={() => setPicking(false)}
        subtitle="Pick the ApexKit account that should be able to publish workspaces."
        onSelect={(picked) => {
          setPicking(false)
          setAssigning(picked)
        }}
      />

      {assigning && (
        <BudgetModal
          api={api}
          account={assigning}
          developer={null}
          onClose={() => setAssigning(null)}
          onSaved={(message) => {
            setAssigning(null)
            onDone(message)
            load()
          }}
          onError={onError}
        />
      )}

      {editing && (
        <BudgetModal
          api={api}
          account={{ id: editing.userId, email: editing.email, role: 'client', name: null }}
          developer={editing}
          onClose={() => setEditing(null)}
          onSaved={(message) => {
            setEditing(null)
            onDone(message)
            load()
          }}
          onError={onError}
        />
      )}
    </div>
  )
}

function BudgetModal({
  api,
  account,
  developer,
  onClose,
  onSaved,
  onError,
}: {
  api: Api
  account: UserRecord
  developer: DeveloperQuota | null
  onClose: () => void
  onSaved: (message: string) => void
  onError: (message: string) => void
}) {
  const [credits, setCredits] = useState(String(developer?.credits ?? 30))
  const [maxWorkspaces, setMaxWorkspaces] = useState(String(developer?.maxWorkspaces ?? 3))
  const [maxLicenceDays, setMaxLicenceDays] = useState(String(developer?.maxLicenceDays ?? 30))
  const [active, setActive] = useState(developer?.active ?? true)
  const [busy, setBusy] = useState(false)

  const save = async () => {
    setBusy(true)
    try {
      if (developer) {
        await api.updateDeveloper(developer.id, {
          credits: Number(credits),
          maxWorkspaces: Number(maxWorkspaces),
          maxLicenceDays: Number(maxLicenceDays),
          active,
        })
        onSaved(`${developer.email} updated`)
      } else {
        await api.createDeveloper({
          email: account.email,
          credits: Number(credits),
          maxWorkspaces: Number(maxWorkspaces),
          maxLicenceDays: Number(maxLicenceDays),
        })
        onSaved(`${account.email} can now publish workspaces`)
      }
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      title={developer ? `Edit budget · ${developer.email}` : 'Assign a budget'}
      subtitle={developer ? undefined : account.email}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={busy}>
            {busy ? 'saving…' : developer ? 'Save budget' : 'Assign budget'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Licence-days" hint="the pool every licence is drawn from">
          <TextInput value={credits} onChange={(event) => setCredits(event.target.value)} inputMode="numeric" />
        </Field>
        <Field label="Workspaces" hint="0 = no limit">
          <TextInput
            value={maxWorkspaces}
            onChange={(event) => setMaxWorkspaces(event.target.value)}
            inputMode="numeric"
          />
        </Field>
        <Field label="Max days / workspace" hint="0 = no limit">
          <TextInput
            value={maxLicenceDays}
            onChange={(event) => setMaxLicenceDays(event.target.value)}
            inputMode="numeric"
          />
        </Field>
        {developer && (
          <Field label="State">
            <label className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5 text-sm">
              <input
                type="checkbox"
                checked={active}
                onChange={(event) => setActive(event.target.checked)}
                className="size-4 accent-violet-500"
              />
              <span className="text-slate-300">{active ? 'active' : 'suspended'}</span>
            </label>
          </Field>
        )}
      </div>
      {!developer && (
        <p className="mt-3 flex items-start gap-1.5 text-[11px] text-slate-500">
          <Plus size={12} className="mt-0.5 shrink-0" />
          The account already exists in ApexKit. This only records what it may publish.
        </p>
      )}
    </Modal>
  )
}

