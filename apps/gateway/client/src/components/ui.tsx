import { useEffect, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { Check, Copy, X } from 'lucide-react'
import type { AppStatus, ComplaintStatus, RequestStatus } from '../api'

type Tone = 'ok' | 'warn' | 'fail' | 'info' | 'muted' | 'accent'

const TONE_CLASS: Record<Tone, string> = {
  ok: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  warn: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  fail: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  info: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
  muted: 'border-slate-700/70 bg-slate-800/50 text-slate-400',
  accent: 'border-violet-500/40 bg-violet-500/15 text-violet-200',
}

const VARIANTS = {
  primary:
    'bg-violet-600 text-white hover:bg-violet-500 shadow-lg shadow-violet-950/40 disabled:bg-violet-900/60 disabled:text-violet-200/60',
  subtle:
    'border border-slate-700/80 bg-slate-900/70 text-slate-200 hover:border-violet-500/60 hover:text-white disabled:opacity-50',
  ghost: 'text-slate-400 hover:bg-slate-800/70 hover:text-white disabled:opacity-40',
  danger: 'border border-rose-500/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20 disabled:opacity-50',
} as const

export function Button({
  variant = 'subtle',
  block,
  size = 'md',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof VARIANTS
  block?: boolean
  size?: 'sm' | 'md'
}) {
  return (
    <button
      {...props}
      className={[
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400',
        'disabled:cursor-not-allowed',
        size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-3.5 py-2 text-sm',
        VARIANTS[variant],
        block ? 'w-full' : '',
        props.className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    />
  )
}

export function Badge({ tone = 'muted', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium tracking-wide ${TONE_CLASS[tone]}`}
    >
      {children}
    </span>
  )
}

const STATUS_TONE: Record<string, Tone> = {
  active: 'ok',
  approved: 'ok',
  resolved: 'ok',
  draft: 'info',
  pending: 'warn',
  in_progress: 'warn',
  open: 'warn',
  expired: 'fail',
  rejected: 'fail',
  revoked: 'fail',
  closed: 'muted',
}

export function StatusPill({ status }: { status: AppStatus | RequestStatus | ComplaintStatus | string }) {
  return <Badge tone={STATUS_TONE[status] ?? 'muted'}>{status.replace('_', ' ')}</Badge>
}

export function Card({
  title,
  subtitle,
  actions,
  children,
  className = '',
}: {
  title?: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section
      className={`rounded-2xl border border-slate-800/80 bg-ink-900/70 shadow-xl shadow-black/20 backdrop-blur ${className}`}
    >
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/70 px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            {title && <h2 className="truncate text-sm font-semibold text-slate-100">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="px-4 py-4 sm:px-5">{children}</div>
    </section>
  )
}

const INPUT_CLASS =
  'w-full rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 ' +
  'focus:border-violet-500/70 focus:outline-none focus:ring-2 focus:ring-violet-500/20 disabled:opacity-50'

export function Field({
  label,
  hint,
  error,
  children,
  className = '',
}: {
  label: string
  hint?: ReactNode
  error?: string | null
  children: ReactNode
  className?: string
}) {
  return (
    <label className={`flex flex-col gap-1.5 ${className}`}>
      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</span>
      {children}
      {error && <span className="text-[11px] leading-snug text-rose-300">{error}</span>}
      {hint && <span className="text-[11px] leading-snug text-slate-500">{hint}</span>}
    </label>
  )
}

export function TextInput({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${INPUT_CLASS} ${className}`} />
}

export function TextArea({ className = '', ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`${INPUT_CLASS} min-h-24 resize-y ${className}`} />
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-800 px-6 py-10 text-center">
      <span aria-hidden className="text-2xl text-slate-600">
        ◍
      </span>
      <h3 className="text-sm font-semibold text-slate-200">{title}</h3>
      <p className="max-w-sm text-xs leading-relaxed text-slate-400">{body}</p>
      {action}
    </div>
  )
}

/** A bottom sheet on a phone, a centred dialog from `sm` up. */
export function Modal({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide,
}: {
  open: boolean
  title: string
  subtitle?: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
    }
  }, [open, onClose])

  if (!open) return null
  // A portal, because a Card's `backdrop-blur` is a containing block for `position: fixed`:
  // a modal rendered inside one was clipped to the card.
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-slate-950/80 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
        className={`flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-slate-800 bg-ink-900 shadow-2xl sm:rounded-2xl ${
          wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'
        }`}
      >
        <header className="flex items-start justify-between gap-3 border-b border-slate-800/70 px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-100">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            aria-label="close"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X size={16} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">{children}</div>
        {footer && (
          <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-800/70 bg-ink-950/40 px-4 py-3 sm:px-5">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  )
}

/** Destructive actions ask for the identifier, so a mis-click cannot delete a workspace. */
export function ConfirmModal({
  open,
  title,
  body,
  confirmLabel = 'Delete',
  requireText,
  onConfirm,
  onClose,
  busy,
}: {
  open: boolean
  title: string
  body: ReactNode
  confirmLabel?: string
  requireText?: string
  onConfirm: () => void
  onClose: () => void
  busy?: boolean
}) {
  const [typed, setTyped] = useState('')
  useEffect(() => {
    if (open) setTyped('')
  }, [open])
  const ready = !requireText || typed.trim() === requireText
  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" onClick={onConfirm} disabled={busy || !ready}>
            {busy ? 'working…' : confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-slate-300">{body}</div>
      {requireText && (
        <div className="mt-4">
          <Field label={`Type “${requireText}” to confirm`}>
            <TextInput value={typed} onChange={(event) => setTyped(event.target.value)} autoFocus />
          </Field>
        </div>
      )}
    </Modal>
  )
}

export function CopyRow({ label, path }: { label: string; path: string }) {
  const [copied, setCopied] = useState(false)
  const absolute = path.startsWith('http') ? path : `${window.location.origin}${path}`
  return (
    <div className="flex items-center gap-2 rounded-lg border border-slate-800/70 bg-slate-900/50 px-2.5 py-1.5">
      <span className="w-24 shrink-0 text-[11px] uppercase tracking-wider text-slate-500">{label}</span>
      <code className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-300" title={absolute}>
        {absolute}
      </code>
      <Button
        variant="ghost"
        size="sm"
        aria-label={`copy ${label}`}
        onClick={() => {
          void navigator.clipboard?.writeText(absolute)
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1200)
        }}
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
      </Button>
    </div>
  )
}

export function Spinner({ label = 'loading…' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 py-4 text-xs text-slate-400">
      <span className="size-4 animate-spin rounded-full border-2 border-slate-700 border-t-violet-400" />
      {label}
    </div>
  )
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: Array<{ id: T; label: string; count?: number }>
  value: T
  onChange: (id: T) => void
}) {
  return (
    <div role="tablist" className="flex flex-wrap gap-1 rounded-xl border border-slate-800/80 bg-ink-900/60 p-1">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          role="tab"
          aria-selected={value === tab.id}
          onClick={() => onChange(tab.id)}
          className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            value === tab.id ? 'bg-violet-600/90 text-white' : 'text-slate-400 hover:bg-slate-800/70 hover:text-white'
          }`}
        >
          {tab.label}
          {typeof tab.count === 'number' && (
            <span className="rounded-full bg-black/30 px-1.5 text-[10px] leading-4">{tab.count}</span>
          )}
        </button>
      ))}
    </div>
  )
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: Tone }) {
  return (
    <div className="rounded-2xl border border-slate-800/80 bg-ink-900/70 px-4 py-3.5">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</span>
      <div className="mt-1">
        <strong className={`text-2xl font-semibold ${tone ? TONE_CLASS[tone].split(' ').pop() : 'text-slate-100'}`}>
          {value}
        </strong>
      </div>
      {hint && <span className="text-[11px] text-slate-500">{hint}</span>}
    </div>
  )
}

/** A `0..max` bar: licence-days and workspace slots both read better than a bare number. */
export function Meter({
  used,
  max,
  label,
  tone = 'accent',
}: {
  used: number
  max: number
  label?: string
  tone?: Tone
}) {
  const pct = max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0
  const fill = tone === 'fail' ? 'bg-rose-500' : tone === 'warn' ? 'bg-amber-400' : 'bg-violet-500'
  return (
    <div className="space-y-1">
      {label && (
        <div className="flex justify-between text-[11px] text-slate-400">
          <span>{label}</span>
          <span className="tabular-nums">
            {used} / {max > 0 ? max : '∞'}
          </span>
        </div>
      )}
      <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
        <div className={`h-full rounded-full ${fill}`} style={{ width: `${max > 0 ? pct : 4}%` }} />
      </div>
    </div>
  )
}
