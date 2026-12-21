import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import type { AppStatus, ComplaintStatus, RequestStatus } from '../api'

type Tone = 'ok' | 'warn' | 'fail' | 'info' | 'muted' | 'accent'

export function Button({
  variant = 'subtle',
  block,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'subtle' | 'ghost' | 'danger'; block?: boolean }) {
  return (
    <button
      {...props}
      className={['btn', variant, block ? 'block' : '', props.className ?? ''].filter(Boolean).join(' ')}
    />
  )
}

export function Badge({ tone = 'muted', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>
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
  return <span className={`pill ${STATUS_TONE[status] ?? 'muted'}`}>{status.replace('_', ' ')}</span>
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
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-head">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}

export function Field({
  label,
  hint,
  children,
  className = '',
}: {
  label: string
  hint?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <label className={`field ${className}`}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  )
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-glyph" aria-hidden>
        ◍
      </div>
      <h3>{title}</h3>
      <p>{body}</p>
      {action}
    </div>
  )
}

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
}: {
  open: boolean
  title: string
  subtitle?: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null
  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div className="modal" role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()}>
        <header>
          <div>
            <h2>{title}</h2>
            {subtitle && <p className="muted">{subtitle}</p>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="close">
            ✕
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  )
}

export function CopyRow({ label, path }: { label: string; path: string }) {
  const [copied, setCopied] = useState(false)
  const absolute = path.startsWith('http') ? path : `${window.location.origin}${path}`
  return (
    <div className="copy-row">
      <span className="copy-label">{label}</span>
      <code title={absolute}>{absolute}</code>
      <Button
        variant="ghost"
        onClick={() => {
          void navigator.clipboard?.writeText(absolute)
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1200)
        }}
      >
        {copied ? 'copied' : 'copy'}
      </Button>
    </div>
  )
}

export function Spinner({ label = 'loading…' }: { label?: string }) {
  return (
    <div className="spinner-row">
      <span className="spinner" />
      <span className="muted">{label}</span>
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
    <div className="tabs" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          role="tab"
          aria-selected={value === tab.id}
          className={value === tab.id ? 'active' : ''}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
          {typeof tab.count === 'number' && <span className="tab-count">{tab.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: Tone }) {
  return (
    <div className={`stat ${tone ?? ''}`}>
      <span className="stat-label">{label}</span>
      <strong>{value}</strong>
      {hint && <span className="stat-hint">{hint}</span>}
    </div>
  )
}
