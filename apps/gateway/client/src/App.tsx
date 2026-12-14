import { useCallback, useEffect, useMemo, useState } from 'react'
import { ApiError, createApi, type AppDetail, type AppSummary, type Health } from './api'
import { UploadCard, UrlRow, VersionsTable, WebhooksPanel, when } from './components/panels'

const TOKEN_KEY = 'apex.gateway.token'

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) ?? '')
  const [draftToken, setDraftToken] = useState('')
  const [health, setHealth] = useState<Health | null>(null)
  const [apps, setApps] = useState<AppSummary[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [detail, setDetail] = useState<AppDetail | null>(null)
  const [events, setEvents] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const api = useMemo(() => createApi(token), [token])

  const fail = useCallback((message: string) => {
    setNotice(null)
    setError(message)
  }, [])

  const done = useCallback((message: string) => {
    setError(null)
    setNotice(message)
  }, [])

  const loadApps = useCallback(async () => {
    if (!token) return
    setLoading(true)
    try {
      const [list, status] = await Promise.all([api.listApps(), api.health()])
      setApps(list.apps)
      setHealth(status)
      setSelected((current) => current ?? list.apps[0]?.uid ?? null)
      setError(null)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        setError('admin token rejected')
      } else {
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    } finally {
      setLoading(false)
    }
  }, [api, token])

  const loadDetail = useCallback(
    async (uid: string) => {
      try {
        setDetail(await api.getApp(uid))
      } catch (cause) {
        fail(cause instanceof Error ? cause.message : String(cause))
      }
    },
    [api, fail],
  )

  useEffect(() => {
    void loadApps()
  }, [loadApps])

  useEffect(() => {
    if (selected) void loadDetail(selected)
    else setDetail(null)
  }, [selected, loadDetail])

  useEffect(() => {
    if (!selected || !token) return
    fetch(`/api/apps/${encodeURIComponent(selected)}/webhooks`, {
      headers: { authorization: `Bearer ${token}` },
    })
      .then((response) => (response.ok ? response.json() : { events: [] }))
      .then((body: { events?: string[] }) => setEvents(body.events ?? []))
      .catch(() => setEvents([]))
  }, [selected, token])

  const refresh = useCallback(async () => {
    await loadApps()
    if (selected) await loadDetail(selected)
  }, [loadApps, loadDetail, selected])

  if (!token) {
    return (
      <div className="gate">
        <form
          className="gate-card"
          onSubmit={(event) => {
            event.preventDefault()
            if (!draftToken.trim()) return
            localStorage.setItem(TOKEN_KEY, draftToken.trim())
            setToken(draftToken.trim())
          }}
        >
          <h1>Apex Gateway</h1>
          <p>Paste the admin token (<code>GATEWAY_ADMIN_TOKEN</code>) to manage apps and schemas.</p>
          <input
            type="password"
            placeholder="admin token"
            value={draftToken}
            onChange={(event) => setDraftToken(event.target.value)}
            autoFocus
          />
          <button className="primary" type="submit" disabled={!draftToken.trim()}>
            unlock
          </button>
        </form>
      </div>
    )
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="logo" />
          <div>
            <strong>Apex Gateway</strong>
            <small>plain JSON in · verified APXW out</small>
          </div>
        </div>
        <div className="status">
          {health ? (
            <>
              <span className={`dot ${health.status === 'ok' ? 'ok' : 'fail'}`} />
              <span>
                apex-kit <code>{health.apexkit}</code> · {health.latencyMs} ms
              </span>
              <span className={`badge ${health.binKeyConfigured ? 'ok' : 'pending'}`}>
                {health.binKeyConfigured ? 'bin key set' : 'no bin key'}
              </span>
            </>
          ) : (
            <span className="muted">connecting…</span>
          )}
          <button
            className="ghost"
            onClick={() => {
              localStorage.removeItem(TOKEN_KEY)
              setToken('')
              setDraftToken('')
              setApps([])
              setDetail(null)
            }}
          >
            lock
          </button>
        </div>
      </header>

      <div className="body">
        <aside>
          <div className="aside-head">
            <h2>Apps</h2>
            <span className="muted">{apps.length}</span>
          </div>
          <ul className="app-list">
            {apps.map((app) => (
              <li key={app.uid}>
                <button
                  className={selected === app.uid ? 'active' : ''}
                  onClick={() => setSelected(app.uid)}
                >
                  <span className="app-name">{app.name}</span>
                  <span className="app-meta">
                    <code>{app.uid}</code>
                    <span className={`badge ${app.verified ? 'ok' : 'pending'}`}>
                      {app.version ?? 'unpublished'}
                    </span>
                  </span>
                </button>
              </li>
            ))}
            {apps.length === 0 && !loading && <li className="muted empty">No apps yet.</li>}
          </ul>
          <NewAppForm
            onCreate={async (input) => {
              try {
                const app = await api.createApp(input)
                done(`app ${app.uid} created`)
                setSelected(app.uid)
                await refresh()
              } catch (cause) {
                fail(cause instanceof Error ? cause.message : String(cause))
              }
            }}
          />
        </aside>

        <main>
          {(error || notice) && (
            <div className={`flash ${error ? 'fail' : 'ok'}`}>
              <span>{error ?? notice}</span>
              <button className="ghost" onClick={() => (error ? setError(null) : setNotice(null))}>
                dismiss
              </button>
            </div>
          )}

          {!detail ? (
            <section className="card empty-state">
              <h2>Select an app</h2>
              <p>Apps hold a version ledger; verifying a version publishes it to devices.</p>
            </section>
          ) : (
            <>
              <section className="card app-head">
                <div>
                  <h1>{detail.app.name}</h1>
                  <p className="muted">
                    <code>{detail.app.uid}</code>
                    {detail.app.manifestId && (
                      <>
                        {' '}
                        · manifest <code>{detail.app.manifestId}</code>
                      </>
                    )}
                  </p>
                </div>
                <div className="publish">
                  <span className={`badge ${detail.app.verified ? 'ok' : 'pending'}`}>
                    {detail.app.verified ? `published ${detail.app.version}` : 'not published'}
                  </span>
                  <small className="muted">{when(detail.app.publishedAt)}</small>
                </div>
              </section>

              <section className="card">
                <header>
                  <h2>Delivery endpoints</h2>
                  <p>What the handset and the update flow read.</p>
                </header>
                <UrlRow label="catalogue" path="/api/workspaces/index.json" />
                <UrlRow label="index.json" path={detail.app.urls.index} />
                <UrlRow label="workspace.bin" path={detail.app.urls.bin} />
                <UrlRow label="share / QR" path={detail.app.urls.share} />
              </section>

              <UploadCard api={api} app={detail} onDone={(m) => void (done(m), refresh())} onError={fail} />
              <VersionsTable api={api} app={detail} onDone={(m) => void (done(m), refresh())} onError={fail} />
              <WebhooksPanel api={api} app={detail} events={events} onDone={(m) => void (done(m), refresh())} onError={fail} />
            </>
          )}
        </main>
      </div>
    </div>
  )
}

function NewAppForm({ onCreate }: { onCreate: (input: { uid: string; name: string; description: string }) => void }) {
  const [open, setOpen] = useState(false)
  const [uid, setUid] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')

  if (!open) {
    return (
      <button className="primary block" onClick={() => setOpen(true)}>
        new app
      </button>
    )
  }

  return (
    <form
      className="new-app"
      onSubmit={(event) => {
        event.preventDefault()
        onCreate({ uid: uid.trim(), name: name.trim() || uid.trim(), description: description.trim() })
        setUid('')
        setName('')
        setDescription('')
        setOpen(false)
      }}
    >
      <input placeholder="uid (owner-pos)" value={uid} onChange={(event) => setUid(event.target.value)} />
      <input placeholder="name" value={name} onChange={(event) => setName(event.target.value)} />
      <input
        placeholder="description"
        value={description}
        onChange={(event) => setDescription(event.target.value)}
      />
      <div className="row">
        <button className="primary" type="submit" disabled={!uid.trim()}>
          create
        </button>
        <button className="ghost" type="button" onClick={() => setOpen(false)}>
          cancel
        </button>
      </div>
    </form>
  )
}
