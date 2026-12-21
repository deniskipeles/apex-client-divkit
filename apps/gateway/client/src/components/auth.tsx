import { useState } from 'react'
import type { Api, Health, SessionUser } from '../api'
import { ApiError } from '../api'
import { Button, Field } from './ui'

const FEATURES = [
  ['Signed bundles only', 'APXW · AES-256-GCM · gzip, sealed in the worker before it leaves ApexKit.'],
  ['Users live in ApexKit', 'Sign-in, passwords and accounts are ApexKit\'s; the gateway only records licence budgets.'],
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
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const result = await api.login(email.trim(), password)
      if (!result.user) throw new ApiError('sign-in did not return a session', 401)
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
          <form onSubmit={submit} className="auth-form">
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
            <Field label="Password">
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="••••••••"
                required
              />
            </Field>

            {error && <div className="flash fail">{error}</div>}

            <Button variant="primary" block type="submit" disabled={busy || !email.trim() || password.length < 8}>
              {busy ? 'working…' : 'Sign in'}
            </Button>
          </form>

          <p className="fineprint">
            Accounts, passwords and roles are ApexKit's. Ask the administrator for an account; the
            gateway only records what a workspace owner may publish.
          </p>
        </div>
      </div>
    </div>
  )
}
