import { useState } from 'react'
import type { Api, Health, SessionUser } from '../api'
import { ApiError } from '../api'
import { Button, Field } from './ui'

const FEATURES = [
  ['Signed bundles only', 'APXW · AES-256-GCM · gzip, sealed in the worker before it leaves ApexKit.'],
  ['Users live in ApexKit', 'Passwords, accounts and roles are ApexKit records — the gateway only signs sessions.'],
  ['Licences, not guesswork', 'Assign a workspace to an account, set an expiry date, revoke it in one click.'],
]

export function AuthScreen({
  api,
  health,
  onSignedIn,
}: {
  api: Api
  health: Health | null
  onSignedIn: (user: SessionUser) => void
}) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [company, setCompany] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const result =
        mode === 'login'
          ? await api.login(email.trim(), password)
          : await api.register({ email: email.trim(), password, name: name.trim(), company: company.trim() })
      onSignedIn(result.user)
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth">
      <div className="auth-brand">
        <div className="brand-lockup">
          <span className="logo" />
          <span className="brand-name">Apex Gateway</span>
        </div>
        <h1>
          Ship DivKit workspaces
          <br />
          <span className="grad">without shipping plaintext.</span>
        </h1>
        <p className="lede">
          Upload a workspace bundle, verify a version, hand out an encrypted update URL. The dashboard,
          the catalogue and the <code>workspace.bin</code> container all come from one place.
        </p>
        <ul className="feature-list">
          {FEATURES.map(([title, body]) => (
            <li key={title}>
              <span className="feature-dot" />
              <div>
                <strong>{title}</strong>
                <p>{body}</p>
              </div>
            </li>
          ))}
        </ul>
        <div className="auth-status">
          <span className={`dot ${health?.status === 'ok' ? 'ok' : 'fail'}`} />
          {health ? (
            <span>
              ApexKit <code>{health.runtime}</code> · {health.latencyMs} ms ·{' '}
              {health.binKeyConfigured ? 'signing key ready' : 'no signing key'}
            </span>
          ) : (
            <span>probing ApexKit…</span>
          )}
        </div>
      </div>

      <div className="auth-panel">
        <div className="auth-card">
          <div className="segmented">
            <button className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')} type="button">
              Sign in
            </button>
            <button
              className={mode === 'register' ? 'active' : ''}
              onClick={() => setMode('register')}
              type="button"
            >
              Create account
            </button>
          </div>

          <form onSubmit={submit} className="auth-form">
            {mode === 'register' && (
              <>
                <Field label="Your name">
                  <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ada Lovelace" />
                </Field>
                <Field label="Company" hint="optional — shown on the admin console">
                  <input
                    value={company}
                    onChange={(event) => setCompany(event.target.value)}
                    placeholder="Acme Retail"
                  />
                </Field>
              </>
            )}
            <Field label="Email">
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@company.com"
                required
              />
            </Field>
            <Field label="Password" hint={mode === 'register' ? 'at least 8 characters' : undefined}>
              <input
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="••••••••"
                required
              />
            </Field>

            {error && <div className="flash fail">{error}</div>}

            <Button variant="primary" block type="submit" disabled={busy || !email.trim() || password.length < 8}>
              {busy ? 'working…' : mode === 'login' ? 'Sign in' : 'Create account'}
            </Button>
          </form>

          <p className="fineprint">
            Accounts are ApexKit users. The gateway stores no password: it registers you through the
            ApexKit admin API and keeps only a signed session cookie.
          </p>
        </div>
      </div>
    </div>
  )
}
