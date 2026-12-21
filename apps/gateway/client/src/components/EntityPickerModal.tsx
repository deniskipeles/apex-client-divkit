import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronsUpDown, Search, X } from 'lucide-react'
import type { MyWorkspace, SchemaRecord, UserRecord } from '../api'
import { Badge, Spinner, StatusPill } from './ui'

/** The input-shaped button that opens a picker. It looks like a field, so forms stay aligned. */
export function PickerTrigger({
  label,
  hint,
  valueLabel,
  placeholder,
  disabled,
  onClear,
  onOpen,
}: {
  label: string
  hint?: ReactNode
  valueLabel: string | null
  placeholder: string
  disabled?: boolean
  onClear?: () => void
  onOpen: () => void
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{label}</span>
      <div className="flex items-stretch gap-1.5">
        <button
          type="button"
          disabled={disabled}
          onClick={onOpen}
          className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5 text-left text-sm transition-colors hover:border-violet-500/60 focus-visible:border-violet-500/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/20 disabled:opacity-50"
        >
          <span className={`min-w-0 truncate ${valueLabel ? 'text-slate-100' : 'text-slate-500'}`}>
            {valueLabel ?? placeholder}
          </span>
          <ChevronsUpDown size={14} className="shrink-0 text-slate-500" />
        </button>
        {valueLabel && onClear && (
          <button
            type="button"
            aria-label={`clear ${label}`}
            onClick={onClear}
            className="rounded-xl border border-slate-800 bg-slate-900/70 px-2.5 text-slate-500 hover:border-rose-500/50 hover:text-rose-300"
          >
            <X size={14} />
          </button>
        )}
      </div>
      {hint && <span className="text-[11px] leading-snug text-slate-500">{hint}</span>}
    </div>
  )
}

export interface EntityPickerModalProps<T> {
  open: boolean
  title: string
  subtitle?: string
  searchPlaceholder?: string
  items: T[]
  loading?: boolean
  selectedId?: string | null
  getId: (item: T) => string
  matchesQuery: (item: T, query: string) => boolean
  renderItem: (item: T, isSelected: boolean) => ReactNode
  onSelect: (item: T) => void
  onClose: () => void
  emptyText?: string
  /** An escape hatch for a value that is not in the list yet: a raw email typed into the search. */
  allowManual?: (query: string) => ReactNode
}

/**
 * One searchable list for every foreign key. The search box is a local filter over the rows the
 * caller already has; nothing here decides what a record means.
 */
export function EntityPickerModal<T>({
  open,
  title,
  subtitle,
  searchPlaceholder = 'Search…',
  items,
  loading,
  selectedId,
  getId,
  matchesQuery,
  renderItem,
  onSelect,
  onClose,
  emptyText = 'Nothing matches that search.',
  allowManual,
}: EntityPickerModalProps<T>) {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return items
    return items.filter((item) => matchesQuery(item, needle))
  }, [items, matchesQuery, query])

  if (!open) return null
  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-950/80 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-slate-800 bg-ink-900 shadow-2xl sm:max-w-lg sm:rounded-2xl"
      >
        <header className="border-b border-slate-800/70 px-4 py-3.5 sm:px-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-100">{title}</h2>
              {subtitle && <p className="mt-0.5 text-xs text-slate-400">{subtitle}</p>}
            </div>
            <button
              onClick={onClose}
              aria-label="close picker"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X size={16} />
            </button>
          </div>
          <div className="relative mt-3">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={searchPlaceholder}
              className="w-full rounded-xl border border-slate-800 bg-slate-900/70 py-2.5 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-violet-500/70 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
            />
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {loading ? (
            <div className="px-3">
              <Spinner />
            </div>
          ) : filtered.length === 0 ? (
            <div className="space-y-3 px-3 py-6 text-center">
              <p className="text-xs text-slate-400">{emptyText}</p>
              {allowManual?.(query)}
            </div>
          ) : (
            <ul className="space-y-1">
              {filtered.map((item) => {
                const id = getId(item)
                const selected = id === selectedId
                return (
                  <li key={id}>
                    <button
                      type="button"
                      onClick={() => onSelect(item)}
                      className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        selected
                          ? 'border-violet-500 bg-violet-500/10'
                          : 'border-transparent hover:border-slate-700 hover:bg-slate-800/50'
                      }`}
                    >
                      <span className="min-w-0 flex-1">{renderItem(item, selected)}</span>
                      {selected && <Check size={15} className="shrink-0 text-violet-300" />}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {allowManual && filtered.length > 0 && <div className="border-t border-slate-800/70 p-2">{allowManual(query)}</div>}
      </div>
    </div>
  )
}

// --- accounts ---------------------------------------------------------------------------------

export function UserPickerModal({
  open,
  users,
  loading,
  selectedEmail,
  onSelect,
  onClose,
  subtitle = 'Every ApexKit account, whichever role it holds.',
  onSearch,
  excludedEmails = [],
}: {
  open: boolean
  users: UserRecord[]
  loading?: boolean
  selectedEmail?: string | null
  onSelect: (user: UserRecord) => void
  onClose: () => void
  subtitle?: string
  /** Ask the platform for a narrower list; the local filter still applies. */
  onSearch?: (query: string) => void
  excludedEmails?: string[]
}) {
  const excluded = useMemo(() => new Set(excludedEmails.map((email) => email.toLowerCase())), [excludedEmails])
  return (
    <EntityPickerModal<UserRecord>
      open={open}
      title="Select an account"
      subtitle={subtitle}
      searchPlaceholder="Search by email, name or id…"
      items={users}
      loading={loading}
      selectedId={users.find((user) => user.email === selectedEmail)?.id ?? null}
      getId={(user) => user.id}
      matchesQuery={(user, query) =>
        user.email.toLowerCase().includes(query) ||
        user.id === query ||
        (user.name ?? '').toLowerCase().includes(query)
      }
      onSelect={onSelect}
      onClose={onClose}
      emptyText="No account matches that search. Accounts are created in ApexKit, not here."
      renderItem={(user, selected) => (
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className={`truncate text-sm ${selected ? 'text-violet-100' : 'text-slate-100'}`}>{user.email}</span>
          <span className="flex items-center gap-1.5 text-[11px] text-slate-500">
            <span className="font-mono">#{user.id}</span>
            {user.name && <span className="truncate">· {user.name}</span>}
            {excluded.has(user.email.toLowerCase()) && <Badge tone="muted">has a budget</Badge>}
          </span>
        </span>
      )}
    />
  )
}

// --- workspaces -------------------------------------------------------------------------------

export function WorkspacePickerModal({
  open,
  workspaces,
  selectedUid,
  onSelect,
  onClose,
}: {
  open: boolean
  workspaces: MyWorkspace[]
  selectedUid?: string | null
  onSelect: (workspace: MyWorkspace) => void
  onClose: () => void
}) {
  return (
    <EntityPickerModal<MyWorkspace>
      open={open}
      title="Select a workspace"
      subtitle="The ticket is filed against this workspace."
      searchPlaceholder="Search by name or uid…"
      items={workspaces}
      selectedId={selectedUid ?? null}
      getId={(workspace) => workspace.uid}
      matchesQuery={(workspace, query) =>
        workspace.name.toLowerCase().includes(query) || workspace.uid.toLowerCase().includes(query)
      }
      onSelect={onSelect}
      onClose={onClose}
      emptyText="You have no workspace yet. Request one first."
      renderItem={(workspace, selected) => (
        <span className="flex min-w-0 items-center justify-between gap-2">
          <span className="min-w-0">
            <span className={`block truncate text-sm ${selected ? 'text-violet-100' : 'text-slate-100'}`}>
              {workspace.name}
            </span>
            <span className="block truncate font-mono text-[11px] text-slate-500">{workspace.uid}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            {workspace.version && <span className="text-[11px] text-slate-500">v{workspace.version}</span>}
            <StatusPill status={workspace.status} />
          </span>
        </span>
      )}
    />
  )
}

// --- versions ---------------------------------------------------------------------------------

export function SchemaPickerModal({
  open,
  schemas,
  selectedId,
  onSelect,
  onClose,
}: {
  open: boolean
  schemas: SchemaRecord[]
  selectedId?: string | null
  onSelect: (schema: SchemaRecord) => void
  onClose: () => void
}) {
  return (
    <EntityPickerModal<SchemaRecord>
      open={open}
      title="Select a version"
      subtitle="Publishing a version is what the handset serves."
      searchPlaceholder="Search by version or digest…"
      items={schemas}
      selectedId={selectedId ?? null}
      getId={(schema) => schema.id}
      matchesQuery={(schema, query) =>
        schema.version.toLowerCase().includes(query) || schema.sha256.toLowerCase().includes(query)
      }
      onSelect={onSelect}
      onClose={onClose}
      emptyText="No version has been uploaded yet."
      renderItem={(schema, selected) => (
        <span className="flex min-w-0 items-center justify-between gap-2">
          <span className="min-w-0">
            <span className={`block text-sm ${selected ? 'text-violet-100' : 'text-slate-100'}`}>
              v{schema.version}
            </span>
            <span className="block truncate font-mono text-[11px] text-slate-500">{schema.sha256.slice(0, 16)}…</span>
          </span>
          <span className="shrink-0">
            <Badge tone={schema.verified ? 'ok' : 'warn'}>{schema.verified ? 'verified' : 'unverified'}</Badge>
          </span>
        </span>
      )}
    />
  )
}

