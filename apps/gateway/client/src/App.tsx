import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Boxes,
  CircleHelp,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react'
import {
  ApiError,
  createApi,
  type Complaint,
  type DeveloperQuota,
  type Health,
  type MyWorkspace,
  type Overview,
  type SessionUser,
  type WorkspaceRequest,
} from './api'
import { AuthScreen } from './components/auth'
import { Meter } from './components/ui'
import { AdminPage } from './pages/admin'
import { AppStudioPage } from './pages/studio'
import { ComplaintsPage, OverviewPage, RequestsPage, WorkspacesPage } from './pages/user'

type Route = 'overview' | 'apps' | 'workspaces' | 'requests' | 'complaints' | 'admin'
type Role = SessionUser['role']

interface Toast {
  kind: 'ok' | 'fail'
  text: string
}

const NAV: Array<{ id: Route; label: string; icon: typeof LayoutDashboard; roles?: Role[] }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'apps', label: 'App Studio', icon: Boxes, roles: ['developer', 'admin'] },
  { id: 'workspaces', label: 'Licensed apps', icon: ShieldCheck },
  { id: 'requests', label: 'Requests', icon: ClipboardList },
  { id: 'complaints', label: 'Support tickets', icon: CircleHelp },
  { id: 'admin', label: 'Admin console', icon: Settings, roles: ['admin'] },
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
  const [drawer, setDrawer] = useState(false)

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

  const loadQuota = useCallback(async () => {
    try {
      setQuota((await api.me()).developer ?? null)
    } catch {
      setQuota(null)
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

  useEffect(() => {
    setDrawer(false)
  }, [route])

  if (user === undefined) {
    return (
      <div className="flex min-h-dvh items-center justify-center gap-2 text-sm text-slate-400">
        <span className="size-4 animate-spin rounded-full border-2 border-slate-700 border-t-violet-400" />
        starting gateway…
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
            setRoute(signedIn.role === 'admin' || signedIn.role === 'developer' ? 'apps' : 'overview')
            await loadQuota()
          }}
        />
        {toast && <ToastBar toast={toast} />}
      </>
    )
  }

  const visibleNav = NAV.filter((item) => !item.roles || item.roles.includes(user.role))
  const counts: Partial<Record<Route, number>> = {
    workspaces: workspaces.length,
    requests: summary?.pendingRequests || undefined,
    complaints: summary?.openComplaints || undefined,
  }

  const sidebar = (
    <div className="flex h-full flex-col gap-4 p-4">
      <div className="flex items-center gap-2.5">
        <span className="grid size-9 place-items-center rounded-xl bg-violet-600/20 text-violet-300">
          <Boxes size={18} />
        </span>
        <div className="min-w-0">
          <strong className="block truncate text-sm text-white">Apex Gateway</strong>
          <span className="block truncate text-[11px] text-slate-500">verified workspaces</span>
        </div>
        <button
          className="ml-auto rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
          onClick={() => setDrawer(false)}
          aria-label="close navigation"
        >
          <X size={16} />
        </button>
      </div>

      <nav className="flex flex-col gap-0.5">
        {visibleNav.map((item) => {
          const Icon = item.icon
          const active = route === item.id
          return (
            <button
              key={item.id}
              onClick={() => setRoute(item.id)}
              aria-current={active ? 'page' : undefined}
              className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm transition-colors ${
                active
                  ? 'bg-violet-600/20 text-violet-100'
                  : 'text-slate-400 hover:bg-slate-800/60 hover:text-white'
              }`}
            >
              <Icon size={15} className={active ? 'text-violet-300' : 'text-slate-500'} />
              <span className="flex-1 text-left">{item.label}</span>
              {counts[item.id] ? (
                <span className="rounded-full bg-slate-800 px-1.5 text-[10px] leading-4 text-slate-300">
                  {counts[item.id]}
                </span>
              ) : null}
            </button>
          )
        })}
      </nav>

      <div className="mt-auto space-y-3">
        {quota && (
          <div className="space-y-2 rounded-xl border border-slate-800/80 bg-slate-900/50 p-3">
            <Meter
              used={quota.usedWorkspaces}
              max={quota.maxWorkspaces}
              label="workspaces"
              tone={quota.maxWorkspaces > 0 && quota.usedWorkspaces >= quota.maxWorkspaces ? 'fail' : 'accent'}
            />
            <div className="flex items-baseline justify-between text-[11px] text-slate-400">
              <span>licence-days</span>
              <strong className="text-sm text-slate-100">{quota.credits}</strong>
            </div>
          </div>
        )}

        <div className="flex items-center gap-2 text-[11px] text-slate-500">
          <span className={`size-1.5 rounded-full ${health?.status === 'ok' ? 'bg-emerald-400' : 'bg-rose-400'}`} />
          {health ? `ApexKit ${health.latencyMs} ms` : 'ApexKit unreachable'}
          <span className="ml-auto rounded-full border border-slate-800 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-slate-400">
            {user.role}
          </span>
        </div>

        <div className="flex items-center gap-2 rounded-xl border border-slate-800/70 bg-slate-900/40 p-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-violet-600/20 text-xs font-semibold text-violet-200">
            {(user.name ?? user.email).slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <strong className="block truncate text-xs text-slate-100">{user.name ?? user.email.split('@')[0]}</strong>
            <span className="block truncate text-[11px] text-slate-500">{user.email}</span>
          </div>
        </div>

        <button
          onClick={async () => {
            await api.logout().catch(() => undefined)
            setUser(null)
            setSummary(null)
            setWorkspaces([])
            setRequests([])
            setComplaints([])
            setQuota(null)
          }}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-800 px-3 py-2 text-xs text-slate-400 hover:border-rose-500/40 hover:text-rose-200"
        >
          <LogOut size={13} /> Sign out
        </button>
      </div>
    </div>
  )

  return (
    <div className="min-h-dvh lg:flex">
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 border-r border-slate-800/70 bg-ink-900/60 backdrop-blur lg:block">
        {sidebar}
      </aside>

      <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-slate-800/70 bg-ink-900/80 px-4 py-3 backdrop-blur lg:hidden">
        <button
          onClick={() => setDrawer(true)}
          aria-label="open navigation"
          className="rounded-lg border border-slate-800 p-1.5 text-slate-300"
        >
          <Menu size={16} />
        </button>
        <div className="min-w-0">
          <strong className="block truncate text-sm text-white">Apex Gateway</strong>
          <span className="block truncate text-[11px] text-slate-500">
            {visibleNav.find((item) => item.id === route)?.label ?? ''}
          </span>
        </div>
        <span className="ml-auto rounded-full border border-slate-800 px-2 py-0.5 text-[10px] uppercase tracking-wider text-slate-400">
          {user.role}
        </span>
      </header>

      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden" role="presentation">
          <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 left-0 w-72 border-r border-slate-800 bg-ink-900 shadow-2xl">
            {sidebar}
          </div>
        </div>
      )}

      <main className={`min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 ${busy ? 'opacity-90' : ''}`}>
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
        {route === 'apps' && (
          <AppStudioPage
            api={api}
            user={user}
            quota={quota}
            onQuota={() => void loadQuota()}
            onError={onError}
            onDone={(message) => {
              onDone(message)
              void loadData()
            }}
          />
        )}
        {route === 'workspaces' && <WorkspacesPage workspaces={workspaces} onError={onError} />}
        {route === 'requests' && (
          <RequestsPage api={api} requests={requests} reload={loadData} onError={onError} onDone={onDone} />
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

      {toast && <ToastBar toast={toast} />}
    </div>
  )
}

function ToastBar({ toast }: { toast: Toast }) {
  return (
    <div
      role="status"
      className={`fixed bottom-4 left-1/2 z-[70] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 rounded-xl border px-4 py-2.5 text-xs shadow-2xl ${
        toast.kind === 'ok'
          ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-100'
          : 'border-rose-500/30 bg-rose-500/15 text-rose-100'
      }`}
    >
      {toast.text}
    </div>
  )
}
