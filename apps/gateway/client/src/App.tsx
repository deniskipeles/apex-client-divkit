import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ApiError,
  createApi,
  type Complaint,
  type Health,
  type MyWorkspace,
  type Overview,
  type DeveloperQuota,
  type SessionUser,
  type WorkspaceRequest,
} from './api'
import { AuthScreen } from './components/auth'
import { AdminPage } from './pages/admin'
import { ComplaintsPage, OverviewPage, RequestsPage, WorkspacesPage } from './pages/user'

type Route = 'overview' | 'workspaces' | 'requests' | 'complaints' | 'admin'

interface Toast {
  kind: 'ok' | 'fail'
  text: string
}

const NAV: Array<{ id: Route; label: string; glyph: string; admin?: boolean }> = [
  { id: 'overview', label: 'Overview', glyph: '◈' },
  { id: 'workspaces', label: 'Workspaces', glyph: '▣' },
  { id: 'requests', label: 'Requests', glyph: '✦' },
  { id: 'complaints', label: 'Complaints', glyph: '◍' },
  { id: 'admin', label: 'Admin console', glyph: '⚙', admin: true },
]

export default function App() {
  const api = useMemo(() => createApi(), [])
  const [user, setUser] = useState<SessionUser | null | undefined>(undefined)
  const [quota, setQuota] = useState<DeveloperQuota | null>(null)
  const [health, setHealth] = useState<Health | null>(null)
  const [route, setRoute] = useState<Route>('overview')
  const [summary, setSummary] = useState<Overview | null>(null)
  const [workspaces, setWorkspaces] = useState<MyWorkspace[]>([])
  const [requests, setRequests] = useState<WorkspaceRequest[]>([])
  const [complaints, setComplaints] = useState<Complaint[]>([])
  const [toast, setToast] = useState<Toast | null>(null)
  const [busy, setBusy] = useState(false)

  const notify = useCallback((kind: Toast['kind'], text: string) => {
    setToast({ kind, text })
    window.setTimeout(() => setToast(null), 4200)
  }, [])
  const onError = useCallback((text: string) => notify('fail', text), [notify])
  const onDone = useCallback((text: string) => notify('ok', text), [notify])

  const loadSession = useCallback(async () => {
    try {
      const session = await api.me()
      setUser(session.user)
      setQuota(session.developer ?? null)
    } catch {
      setUser(null)
    }
  }, [api])

  const loadData = useCallback(async () => {
    if (!user) return
    setBusy(true)
    try {
      const [overview, mine, myRequests, myComplaints] = await Promise.all([
        api.overview(),
        api.myWorkspaces(),
        api.myRequests(),
        api.myComplaints(),
      ])
      setSummary(overview.summary)
      setWorkspaces(mine.workspaces)
      setRequests(myRequests.requests)
      setComplaints(myComplaints.complaints)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        setUser(null)
      } else {
        onError(cause instanceof Error ? cause.message : String(cause))
      }
    } finally {
      setBusy(false)
    }
  }, [api, onError, user])

  useEffect(() => {
    void loadSession()
    api.health().then(setHealth).catch(() => setHealth(null))
  }, [api, loadSession])

  useEffect(() => {
    void loadData()
  }, [loadData])

  if (user === undefined) {
    return (
      <div className="boot">
        <span className="spinner" />
        <p className="muted">starting gateway…</p>
      </div>
    )
  }

  if (user === null) {
    return (
      <>
        <AuthScreen
          api={api}
          health={health}
          onSignedIn={async (signedIn) => {
            setUser(signedIn)
            setRoute('overview')
            try {
              setQuota((await api.me()).developer ?? null)
            } catch {
              setQuota(null)
            }
          }}
        />
        {toast && <div className={`toast ${toast.kind}`}>{toast.text}</div>}
      </>
    )
  }

  const counts: Record<Route, number | undefined> = {
    overview: undefined,
    workspaces: workspaces.length,
    requests: summary?.pendingRequests || undefined,
    complaints: summary?.openComplaints || undefined,
    admin: undefined,
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand-lockup">
          <span className="logo" />
          <div>
            <strong>Apex Gateway</strong>
            <small>verified workspaces</small>
          </div>
        </div>

        <nav>
          {NAV.filter((item) => !item.admin || user.role === 'admin').map((item) => (
            <button
              key={item.id}
              className={route === item.id ? 'active' : ''}
              onClick={() => setRoute(item.id)}
            >
              <span className="nav-glyph" aria-hidden>
                {item.glyph}
              </span>
              <span>{item.label}</span>
              {counts[item.id] ? <span className="nav-count">{counts[item.id]}</span> : null}
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          {quota && (
            <div className="quota" title="Licence-days left and workspaces in use">
              <span>
                <strong>{quota.credits}</strong> licence-day{quota.credits === 1 ? '' : 's'} left
              </span>
              <span className="muted small">
                {quota.usedWorkspaces} / {quota.maxWorkspaces || '∞'} workspaces
              </span>
            </div>
          )}
          <div className="health-row">
            <span className={`dot ${health?.status === 'ok' ? 'ok' : 'fail'}`} />
            <span className="muted small">
              {health ? `ApexKit ${health.latencyMs} ms` : 'ApexKit unreachable'}
            </span>
            <span className="role-chip">{user.role}</span>
          </div>
          <div className="account">
            <div className="avatar">{(user.name ?? user.email).slice(0, 1).toUpperCase()}</div>
            <div>
              <strong>{user.name ?? user.email.split('@')[0]}</strong>
              <span className="muted small">{user.email}</span>
            </div>
          </div>
          <div className="row">
            <button
              className="btn ghost block"
              onClick={async () => {
                await api.logout().catch(() => undefined)
                setUser(null)
                setSummary(null)
                setWorkspaces([])
                setRequests([])
                setComplaints([])
              }}
            >
              Sign out
            </button>
          </div>
        </div>
      </aside>

      <main className={`content ${busy ? 'busy' : ''}`}>
        {route === 'overview' && summary && (
          <OverviewPage
            user={user}
            summary={summary}
            workspaces={workspaces}
            requests={requests}
            complaints={complaints}
            onNavigate={setRoute}
          />
        )}
        {route === 'workspaces' && <WorkspacesPage workspaces={workspaces} onError={onError} />}
        {route === 'requests' && (
          <RequestsPage
            api={api}
            requests={requests}
            reload={loadData}
            onError={onError}
            onDone={onDone}
          />
        )}
        {route === 'complaints' && (
          <ComplaintsPage
            api={api}
            complaints={complaints}
            workspaces={workspaces}
            reload={loadData}
            onError={onError}
            onDone={onDone}
          />
        )}
        {route === 'admin' && user.role === 'admin' && (
          <AdminPage api={api} user={user} onError={onError} onDone={onDone} />
        )}
      </main>

      {toast && <div className={`toast ${toast.kind}`}>{toast.text}</div>}
    </div>
  )
}
