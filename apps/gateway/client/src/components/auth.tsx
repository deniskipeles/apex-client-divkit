import { useState } from 'react'
import { Boxes, KeyRound, Loader2, ShieldCheck, Sparkles } from 'lucide-react'
import type { Api, Health, SessionUser } from '../api'
import { ApiError } from '../api'
import { Badge, Button, TextInput } from './ui'

const FEATURES = [
  {
    icon: ShieldCheck,
    title: 'Signed bundles only',
    body: 'APXW · AES-256-GCM · gzip, sealed in the worker before it leaves ApexKit.',
  },
  {
    icon: KeyRound,
    title: 'Accounts live in ApexKit',
    body: 'Sign-in, passwords and roles are ApexKit’s; the gateway only records licence budgets.',
  },
  {
    icon: Sparkles,
    title: 'Licences, not guesswork',
    body: 'Give a workspace an expiry, a plan and an owner — and see exactly when it stops being served.',
  },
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
    <div className="grid min-h-dvh grid-cols-1 lg:grid-cols-2">
      <div className="relative hidden flex-col justify-between overflow-hidden border-r border-slate-800/70 bg-ink-900/50 p-10 lg:flex">
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-xl bg-violet-600/20 text-violet-300">
            <Boxes size={18} />
          </span>
          <span className="text-sm font-semibold text-white">Apex Gateway</span>
        </div>

        <div className="max-w-md">
          <h1 className="text-3xl font-semibold leading-tight tracking-tight text-white">
            Ship DivKit workspaces
            <br />
            <span className="text-violet-300">without shipping plaintext.</span>
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-400">
            Upload a workspace bundle, verify a version, hand out an encrypted update URL. The dashboard, the
            catalogue and the <code className="rounded bg-slate-800/70 px-1 py-0.5 text-[11px]">workspace.bin</code>{' '}
            container all come from one place.
          </p>
          <ul className="mt-6 space-y-3">
            {FEATURES.map((feature) => {
              const Icon = feature.icon
              return (
                <li key={feature.title} className="flex gap-2.5">
                  <Icon size={15} className="mt-0.5 shrink-0 text-violet-300" />
                  <div>
                    <p className="text-xs font-medium text-slate-200">{feature.title}</p>
                    <p className="text-[11px] leading-relaxed text-slate-500">{feature.body}</p>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-500">
          <span className={`size-1.5 rounded-full ${health?.status === 'ok' ? 'bg-emerald-400' : 'bg-rose-400'}`} />
          {health ? `ApexKit ${health.latencyMs} ms · ${health.runtime}` : 'ApexKit unreachable'}
        </div>
      </div>

      <div className="flex items-center justify-center p-5 sm:p-8">
        <div className="w-full max-w-sm">
          <div className="mb-5 flex items-center justify-between lg:hidden">
            <div className="flex items-center gap-2">
              <span className="grid size-8 place-items-center rounded-lg bg-violet-600/20 text-violet-300">
                <Boxes size={16} />
              </span>
              <span className="text-sm font-semibold text-white">Apex Gateway</span>
            </div>
            <Badge tone={health?.status === 'ok' ? 'ok' : 'fail'}>
              {health ? `${health.latencyMs} ms` : 'offline'}
            </Badge>
          </div>

          <h2 className="text-lg font-semibold text-white">Sign in</h2>
          <p className="mt-1 text-xs text-slate-400">
            Accounts are ApexKit users. Ask the administrator if you need one.
          </p>

          <form onSubmit={submit} className="mt-5 space-y-3">
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Email</span>
              <TextInput
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@company.com"
                required
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Password</span>
              <TextInput
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="••••••••"
                required
              />
            </label>

            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {error}
              </div>
            )}

            <Button
              variant="primary"
              block
              type="submit"
              disabled={busy || !email.trim() || password.length < 1}
            >
              {busy ? (
                <>
                  <Loader2 size={14} className="animate-spin" /> signing in…
                </>
              ) : (
                'Sign in'
              )}
            </Button>
          </form>

          <p className="mt-4 text-[11px] leading-relaxed text-slate-500">
            The gateway stores no password. ApexKit verifies the credentials and the token is what this tab keeps.
          </p>
        </div>
      </div>
    </div>
  )
}
