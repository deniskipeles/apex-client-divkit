import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  color,
  buildCardModel,
  display,
  luminance,
  parseHexColor,
  runActions,
  type ActionHost,
  type BlockProps,
  type BoxStyle,
  type ChartSpec,
  type DivValue,
  type DivVars,
  type NavNode,
  type RenderAction,
  type RenderNode,
  type SizeSpec,
  stackStyle,
} from '@apex/pos-ui/android-runtime'
import { IconGlyph } from './IconGlyph'

// ---------------------------------------------------------------------------
// AndroidCard — renders the pure model from `@apex/pos-ui/android-runtime`.
//
// This is a Compose-semantics port, not a DivKit client: node types, defaults,
// expression resolution and action folding all come from the runtime module that
// mirrors `DivKitMultiplatform.kt`. Nothing here invents a fallback the device
// does not have — an unknown type is already dropped by the model.
// ---------------------------------------------------------------------------

export interface AndroidCardProps {
  card: unknown
  variables: DivVars
  /** Live variables, so a URL dispatch sees writes made while it was awaiting. */
  getVariables?: () => DivVars
  isDark?: boolean
  onAction: (url: string, payload: unknown) => Promise<void> | void
  onSetVariable: (name: string, value: DivValue) => void
  onEvent?: (text: string) => void
}

const WEIGHT: Record<string, number> = { light: 300, regular: 400, medium: 500, bold: 700 }

export function AndroidCard({ card, variables, getVariables, isDark = true, onAction, onSetVariable, onEvent }: AndroidCardProps) {
  const model = useMemo(() => buildCardModel(card, variables), [card, variables])

  const host: ActionHost = {
    getVariables: () => getVariables?.() ?? variables,
    setVariable: onSetVariable,
    dispatchUrl: async (url, payload) => {
      onEvent?.(`dispatch ${url}`)
      await onAction(url, payload)
    },
  }

  const fire = (actions: RenderAction[]) => {
    void runActions(actions, host)
  }

  if (!model) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-[11px] text-ink-faint">
        This card renders nothing on Android — every node is hidden or of a type the device drops.
      </div>
    )
  }

  return (
    <div
      className="android-card h-full w-full overflow-hidden"
      // The card viewport is what DivKit measures the document against, so `cqh` inside the
      // card resolves to the phone screen rather than to a content-derived ancestor.
      style={{ position: 'relative', containerType: 'size' }}
    >
      <NodeView node={model} variables={variables} isDark={isDark} fire={fire} host={host} onSetVariable={onSetVariable} />
    </div>
  )
}

interface NodeProps {
  node: RenderNode
  /** The parent flex axis, so a `match_parent` child fills what is left instead of a full 100%. */
  parentLayout?: 'horizontal' | 'vertical'
  variables: DivVars
  isDark: boolean
  surfaceHex?: string
  fire: (actions: RenderAction[]) => void
  host: ActionHost
  onSetVariable: (name: string, value: DivValue) => void
}

function applyDimension(size: SizeSpec | undefined, axis: 'width' | 'height', style: CSSProperties) {
  if (!size) return
  if (size.type === 'fixed') style[axis] = `${size.value}px`
  else if (size.type === 'match_parent') style[axis] = '100%'
  else if (size.type === 'wrap_content') {
    style[axis] = 'fit-content'
    // DivKit measures `wrap_content` under the parent's AT_MOST constraint, so a modal panel
    // stops at the scrim and its gallery scrolls. `fit-content` alone never clamps. A
    // percentage max cannot do it either: inside a `match_parent` overlay the parent's height
    // is content-derived in CSS, so `100%` resolves to `none` and the panel ran past the
    // screen (the walk-in form opened mid-scroll with its header and buttons off-screen).
    // The card viewport is a size container, so `cqh` is the measurement DivKit makes.
    if (axis === 'height') style.maxHeight = '100cqh'
  }
  else if (size.type === 'weighted') {
    style.flexGrow = size.weight
    style.flexBasis = 0
    if (axis === 'width') style.minWidth = 0
    else style.minHeight = 0
  }
}

function boxStyle(box: BoxStyle, isDark: boolean): CSSProperties {
  const style: CSSProperties = {}
  if (box.margin) style.margin = `${box.margin.top}px ${box.margin.right}px ${box.margin.bottom}px ${box.margin.left}px`
  if (box.padding) style.padding = `${box.padding.top}px ${box.padding.right}px ${box.padding.bottom}px ${box.padding.left}px`
  if (box.background) style.background = color(box.background)
  if (box.border) {
    style.border = `${box.border.width}px solid ${color(box.border.color)}`
    style.borderRadius = `${box.border.radius}px`
  } else if (box.radius) {
    style.borderRadius = `${box.radius}px`
  }
  applyDimension(box.width, 'width', style)
  applyDimension(box.height, 'height', style)
  if (box.weight) {
    style.flexGrow = box.weight
    style.flexBasis = 0
    style.minWidth = 0
  }
  return style
}

function NodeView({
  node,
  parentLayout,
  variables,
  isDark,
  surfaceHex,
  fire,
  host,
  onSetVariable,
}: NodeProps): ReactNode {
  if (node.kind === 'nothing') return null
  const nodeSurface = node.box.background ?? surfaceHex
  const style = boxStyle(node.box, isDark)
  // A row's `match_parent` child shares the row with its siblings (the device measures it against
  // what is left), so it flexes instead of claiming the whole width and pushing them off the card.
  if (parentLayout === 'horizontal' && node.box.width?.type === 'match_parent') {
    delete style.width
    style.flex = '1 1 0%'
    style.minWidth = 0
  }
  if (parentLayout === 'vertical' && node.box.height?.type === 'match_parent') {
    delete style.height
    style.flex = '1 1 0%'
    style.minHeight = 0
  }

  switch (node.kind) {
    case 'container':
    case 'gallery':
    case 'grid': {
      const grid = node.kind === 'grid' ? { display: 'grid', gridTemplateColumns: `repeat(${node.columnCount}, minmax(0, 1fr))` } : {}
      const horizontal = node.kind === 'grid' ? false : node.layout === 'horizontal'
      const overlap = node.kind === 'container' && node.layout === 'overlap'
      const flow =
        overlap
          ? { display: 'grid', gridTemplateAreas: '"stack"', gridTemplateColumns: 'minmax(0, 1fr)', gridTemplateRows: 'minmax(0, 1fr)' }
          : node.kind === 'container'
          ? { display: 'flex', flexDirection: horizontal ? 'row' : 'column' }
          : node.kind === 'gallery'
            ? node.layout === 'vertical'
              ? // DivKit measures a wrapping gallery under the parent's AT_MOST height, so a
                // gallery inside a clamped modal panel scrolls instead of spilling past it.
                // Shrink-only: a gallery must still hug its rows when the space is there.
                { display: 'flex', flexDirection: 'column', overflowY: 'auto', minHeight: 0, flexShrink: 1, flexBasis: 'auto' }
              : { display: 'flex', flexDirection: 'row', overflowX: 'auto', minWidth: 0, flexShrink: 1, flexBasis: 'auto' }
            : {}
      // DivKit `content_alignment_*`: the main axis maps to `justifyContent`,
      // the cross axis to `alignItems` — same split the Compose renderer makes.
      const mainAxis = horizontal ? node.box.alignHorizontal : node.box.alignVertical
      const crossAxis = horizontal ? node.box.alignVertical : node.box.alignHorizontal
      return (
        <div
          onClick={node.actions.length > 0 ? () => fire(node.actions) : undefined}
          data-gallery={node.kind === 'gallery' ? (horizontal ? 'horizontal' : 'vertical') : undefined}
          style={
            {
              ...style,
              ...flow,
              ...grid,
              gap: `${node.spacing}px`,
              cursor: node.actions.length > 0 ? 'pointer' : undefined,
              ...(mainAxis ? { justifyContent: mainAxis } : {}),
              ...(crossAxis ? { alignItems: crossAxis } : {}),
            } as CSSProperties
          }
        >
          {node.children.map((child, index) =>
            overlap ? (
              <div
                key={child.key}
                style={{
                  ...stackStyle(index),
                  display: 'flex',
                  flexDirection: 'column',
                  minWidth: 0,
                  minHeight: 0,
                  justifySelf: child.box.selfHorizontal ?? 'stretch',
                  alignSelf: child.box.selfVertical ?? 'stretch',
                }}
              >
                <NodeView
                  node={child}
                  variables={variables}
                  isDark={isDark}
                  surfaceHex={nodeSurface}
                  fire={fire}
                  host={host}
                  onSetVariable={onSetVariable}
                />
              </div>
            ) : (
              <NodeView
                key={child.key}
                node={child}
                parentLayout={horizontal ? 'horizontal' : 'vertical'}
                variables={variables}
                isDark={isDark}
                surfaceHex={nodeSurface}
                fire={fire}
                host={host}
                onSetVariable={onSetVariable}
              />
            ),
          )}
        </div>
      )
    }
    case 'text':
      return (
        <div
          onClick={node.actions.length > 0 ? () => fire(node.actions) : undefined}
          style={{
            ...style,
            color: color(node.color),
            fontSize: `${node.fontSize}px`,
            fontWeight: WEIGHT[node.fontWeight],
            textAlign: node.align,
            fontFamily: node.monospace ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : undefined,
            whiteSpace: 'pre-wrap',
            lineHeight: node.lineHeight ? `${node.lineHeight}px` : 1.2,
            overflow: 'hidden',
            cursor: node.actions.length > 0 ? 'pointer' : undefined,
            ...(node.maxLines
              ? {
                  display: '-webkit-box',
                  WebkitLineClamp: node.maxLines,
                  WebkitBoxOrient: 'vertical' as const,
                }
              : {}),
          }}
        >
          {node.text}
        </div>
      )
    case 'button': {
      const label = color(node.textColor)
      return (
        <button
          type="button"
          onClick={() => fire(node.actions)}
          style={{
            ...style,
            background: color(node.background),
            color: label,
            borderRadius: node.radius,
            fontSize: `${node.fontSize}px`,
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            justifyContent: node.align === 'left' ? 'flex-start' : 'center',
            gap: 8,
            padding: style.padding ?? '10px 14px',
            minHeight: 48,
            cursor: 'pointer',
            width: node.box.width ? undefined : '100%',
            textAlign: 'left',
          }}
        >
          {node.icon ? <IconGlyph reference={node.icon} size={18} color={label} /> : null}
          <span style={{ display: 'flex', flexDirection: 'column' }}>
            <span>{node.text}</span>
            {node.subtitle ? <span style={{ fontWeight: 400, fontSize: 11, opacity: 0.85 }}>{node.subtitle}</span> : null}
          </span>
        </button>
      )
    }
    case 'input': {
      const inputSurface = color(nodeSurface ?? '#FFFFFF')
      const onLight = luminance(parseHexColor(inputSurface)) > 0.5
      return (
        <label style={{ ...style, display: 'block' }}>
          <input
            value={node.value}
            placeholder={node.hint}
            onChange={(event) => onSetVariable(node.variable, event.target.value)}
            style={{
              width: '100%',
              borderRadius: 10,
              border: `1px solid ${color(onLight ? '#E6E8EF' : '#334155')}`,
              background: inputSurface,
              color: color(onLight ? '#111319' : '#F8FAFC'),
              padding: '10px 12px',
              fontSize: 14,
            }}
          />
        </label>
      )
    }
    case 'date_input': {
      const value = display(variables[node.variable] ?? '')
      const inputType = node.mode === 'time' ? 'time' : node.mode === 'datetime' ? 'datetime-local' : 'date'
      const dateSurface = color(node.backgroundColor ?? nodeSurface ?? (isDark ? '#0F172A' : '#FFFFFF'))
      const dateOnLight = luminance(parseHexColor(dateSurface)) > 0.5
      const commit = (raw: string) => {
        const formatted = formatPicked(raw, node.mode, node.format)
        onSetVariable(node.variable, formatted)
        if (formatted) fire(node.onChange)
      }
      return (
        <label style={{ ...style, display: 'block' }}>
          {node.label ? <span style={{ display: 'block', fontSize: 12, opacity: 0.7, marginBottom: 4 }}>{node.label}</span> : null}
          <input
            type={inputType}
            value={toInputValue(value, node.mode)}
            min={node.minDate}
            max={node.maxDate}
            aria-label={node.label ?? node.placeholder}
            onChange={(event) => commit(event.target.value)}
            style={{
              width: '100%',
              borderRadius: 10,
              border: `1px solid ${color(node.borderColor ?? (dateOnLight ? '#E6E8EF' : '#334155'))}`,
              background: dateSurface,
              color: color(node.textColor ?? (dateOnLight ? '#111319' : '#F8FAFC')),
              padding: '10px 12px',
              fontSize: 14,
            }}
          />
          {!value ? (
            <span style={{ fontSize: 11, opacity: 0.55, color: node.placeholderColor ? color(node.placeholderColor) : undefined }}>
              {node.placeholder}
            </span>
          ) : null}
        </label>
      )
    }
    case 'search_input': {
      const value = display(variables[node.variable] ?? '')
      const submit = () => fire(node.onSearch)
      const schedule = () => {
        if (node.debounceMs <= 0) return
        const previous = debounceTimers.get(node.key)
        if (previous) clearTimeout(previous)
        debounceTimers.set(node.key, setTimeout(() => {
          debounceTimers.delete(node.key)
          submit()
        }, node.debounceMs))
      }
      const inputSurface = color(node.backgroundColor ?? nodeSurface ?? (isDark ? '#0F172A' : '#FFFFFF'))
      const onLight = luminance(parseHexColor(inputSurface)) > 0.5
      // The block's own colours, defaulted exactly like `SduiCustomBlocks`' `search_input`
      // branch, so a card that authors none still draws a light field on a light card.
      const textInk = color(node.textColor ?? '#0F172A')
      const hintInk = color(node.placeholderColor ?? '#94A3B8')
      const iconInk = color('#64748B')
      return (
        <div style={{ ...style, position: 'relative', display: 'flex', alignItems: 'center' }}>
          <span style={{ position: 'absolute', left: 12, display: 'flex' }}>
            <IconGlyph reference="icons://native/search" size={20} color={iconInk} />
          </span>
          <input
            type="search"
            value={value}
            placeholder={node.placeholder}
            onChange={(event) => {
              onSetVariable(node.variable, event.target.value)
              schedule()
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submit()
            }}
            style={{
              width: '100%',
              minHeight: 52,
              borderRadius: 12,
              border: `1px solid ${color(node.borderColor ?? '#CBD5E1')}`,
              background: inputSurface,
              color: textInk,
              padding: '12px 12px 12px 42px',
              fontSize: 15,
              ['--apex-placeholder' as string]: hintInk,
            } as CSSProperties}
          />
          {value ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                onSetVariable(node.variable, '')
                fire(node.onClear.length > 0 ? node.onClear : node.onSearch)
              }}
              style={{ position: 'absolute', right: 8, background: 'none', border: 'none', color: 'inherit', opacity: 0.6, cursor: 'pointer', fontSize: 15 }}
            >
              ×
            </button>
          ) : null}
        </div>
      )
    }
    case 'separator':
      return (
        <div
          style={{
            ...style,
            background: color(node.color),
            ...(node.orientation === 'vertical'
              ? { width: node.thickness, height: style.height ?? '100%' }
              : { height: node.thickness, width: style.width ?? '100%' }),
          }}
        />
      )
    case 'image': {
      const sized = node.box.width || node.box.height
      const box = {
        width: node.box.width ? undefined : node.size,
        height: node.box.height ? undefined : node.size,
      }
      return (
        <div
          style={{
            ...style,
            display: 'flex',
            justifyContent: node.align === 'left' ? 'flex-start' : node.align === 'right' ? 'flex-end' : 'center',
            overflow: 'hidden',
          }}
        >
          {node.bitmap ? (
            <img
              src={node.source}
              alt={node.contentDescription ?? ''}
              style={{
                ...box,
                borderRadius: node.box.border?.radius ?? node.box.radius ?? 0,
                objectFit: node.scale === 'fill' ? 'fill' : node.scale === 'crop' ? 'cover' : 'contain',
                background: node.placeholderColor ? color(node.placeholderColor) : undefined,
                ...(sized ? { flex: 1, minWidth: 0, minHeight: 0 } : {}),
              }}
            />
          ) : (
            <IconGlyph
              reference={node.source}
              size={node.size}
              color={node.tint ? color(node.tint) : undefined}
            />
          )}
        </div>
      )
    }
    case 'json_list':
      return (
        <div style={{ ...style, display: 'flex', flexDirection: 'column', gap: `${node.itemSpacing}px` }}>
          {node.rows.length === 0 ? (
            <div style={{ color: color('#64748B'), fontSize: 12 }}>{node.emptyText}</div>
          ) : (
            node.rows.map((row) => (
              <NodeView
                key={row.key}
                node={row}
                variables={variables}
                isDark={isDark}
                surfaceHex={nodeSurface}
                fire={fire}
                host={host}
                onSetVariable={onSetVariable}
              />
            ))
          )}
        </div>
      )
    case 'state':
      return (
        <div style={style}>
          <NodeView
            node={node.child}
            variables={variables}
            isDark={isDark}
            surfaceHex={nodeSurface}
            fire={fire}
            host={host}
            onSetVariable={onSetVariable}
          />
        </div>
      )
    case 'nav':
      return (
        <NavView
          node={node}
          variables={variables}
          isDark={isDark}
          surfaceHex={nodeSurface}
          style={style}
          host={host}
          onSetVariable={onSetVariable}
        />
      )
    case 'chart':
      return (
        <ChartView
          spec={node.spec}
          isDark={isDark}
          style={style}
          surfaceHex={nodeSurface}
          onSetVariable={onSetVariable}
        />
      )
    case 'block':
      return (
        <BlockView
          block={node.block}
          style={style}
          isDark={isDark}
          surfaceHex={nodeSurface}
          variables={variables}
          fire={fire}
          host={host}
          onSetVariable={onSetVariable}
        />
      )
    default:
      return null
  }
}

/**
 * `sdui_nav` owns a push/pop stack. A `nav://` action whose target is one of the
 * pages is handled locally; anything else (a host card id, `sheet://…`) goes to
 * the surrounding host, exactly like the Compose branch.
 */
function NavView({
  node,
  variables,
  isDark,
  surfaceHex,
  style,
  host,
  onSetVariable,
}: {
  node: NavNode
  variables: DivVars
  isDark: boolean
  surfaceHex?: string
  style: CSSProperties
  host: ActionHost
  onSetVariable: (name: string, value: DivValue) => void
}) {
  const initial = node.initial || node.pages[0]?.id || ''
  const [stack, setStack] = useState<string[]>(initial ? [initial] : [])
  const pages = new Map(node.pages.map((page) => [page.id, page.node]))
  const activeId = stack[stack.length - 1] ?? initial
  const active = pages.get(activeId)
  const pageRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    pageRef.current?.scrollTo({ top: 0 })
  }, [activeId])

  const navHost: ActionHost = {
    getVariables: () => host.getVariables(),
    setVariable: (name, value) => host.setVariable(name, value),
    dispatchUrl: async (url, payload) => {
      const target = /^nav:\/\/(push|replace|reset)\?id=([^&#]+)/.exec(url)
      if (target) {
        const id = decodeURIComponent(target[2])
        if (!pages.has(id)) return host.dispatchUrl(url, payload)
        const op = target[1]
        setStack((current) => {
          const next = current.length > 0 ? [...current] : initial ? [initial] : []
          if (op === 'push') next.push(id)
          else if (op === 'replace') next[next.length - 1] = id
          else next.splice(0, next.length, id)
          return next
        })
        return
      }
      if (url === 'nav://pop') {
        setStack((current) => (current.length > 1 ? current.slice(0, -1) : current))
        return
      }
      return host.dispatchUrl(url, payload)
    },
  }

  const fire = (actions: RenderAction[]) => void runActions(actions, navHost)
  if (!active) return null
  const onTab = node.tabs.some((tab) => tab.id === activeId)
  // Tabs are the card's: a page the card did not declare as a tab renders without a footer.
  const showTabs = onTab
  // The bar is part of the card: it takes the page's own surface unless the card styles it, so a
  // light page never gets a dark strip pinned to it (`SduiCustomBlocks.SduiNavBlock`).
  const pageSurface = pageSurfaceOf(active) ?? surfaceHex
  const barSurface = node.surface ?? pageSurface ?? '#152033'
  const onLightBar = luminance(parseHexColor(color(barSurface))) > 0.5
  const barSelected = node.activeColor ?? (onLightBar ? '#0F172A' : '#38BDF8')
  const barUnselected = node.inactiveColor ?? (onLightBar ? '#64748B' : '#94A3B8')
  const barIndicator = node.indicatorColor ?? (onLightBar ? '#E2E8F0' : 'rgba(56,189,248,0.16)')
  const barElevation = node.elevation ?? (onLightBar ? 0 : 4)
  const tabLabelSize = node.labelSize ?? 11
  return (
    <div
      style={{
        ...style,
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
      }}
    >
      <div ref={pageRef} style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
        <NodeView
          node={active}
          variables={variables}
          isDark={isDark}
          surfaceHex={surfaceHex}
          fire={fire}
          host={navHost}
          onSetVariable={onSetVariable}
        />
      </div>
      {showTabs ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'stretch',
            minHeight: 80,
            paddingTop: 8,
            paddingBottom: 10,
            background: color(barSurface),
            boxShadow: barElevation > 0 ? '0 -2px 10px rgba(15,23,42,0.28)' : undefined,
          }}
        >
          {node.tabs.map((tab) => {
            const selected = tab.id === activeId
            const tabColor = selected ? color(barSelected) : color(barUnselected)
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setStack([tab.id])
                  fire(tab.actions)
                }}
                style={{
                  flex: 1,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 3,
                  padding: '0 2px',
                  border: 'none',
                  background: 'transparent',
                  color: tabColor,
                  fontSize: tabLabelSize,
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                <span
                  style={{
                    width: 64,
                    height: 32,
                    borderRadius: 16,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: selected ? color(barIndicator) : 'transparent',
                  }}
                >
                  <IconGlyph reference={tab.icon} size={24} color={tabColor} />
                </span>
                <span style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {tab.label}
                </span>
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

/** The surface a page paints, looked for in its children — `SduiCustomBlocks.pageSurfaceColor`. */
function pageSurfaceOf(node: RenderNode, depth = 0): string | undefined {
  if (depth > 3) return undefined
  if (node.box.background) return node.box.background
  const kids =
    node.kind === 'container' || node.kind === 'gallery' || node.kind === 'grid'
      ? node.children
      : node.kind === 'json_list'
        ? node.rows
        : node.kind === 'state'
          ? [node.child]
          : []
  for (const child of kids) {
    const found = pageSurfaceOf(child, depth + 1)
    if (found) return found
  }
  return undefined
}

function BlockView({
  block,
  style,
  isDark,
  surfaceHex,
  variables,
  fire,
  host,
  onSetVariable,
}: {
  block: BlockProps
  style: CSSProperties
  isDark: boolean
  surfaceHex?: string
  variables: DivVars
  fire: (actions: RenderAction[]) => void
  host: ActionHost
  onSetVariable: (name: string, value: DivValue) => void
}) {
  const caption: CSSProperties = { color: color('#94A3B8'), fontSize: 11 }
  const inner = (children: RenderNode[]) =>
    children.map((child) => (
      <NodeView
        key={child.key}
        node={child}
        variables={variables}
        isDark={isDark}
        surfaceHex={surfaceHex}
        fire={fire}
        host={host}
        onSetVariable={onSetVariable}
      />
    ))

  switch (block.type) {
    case 'sticky_footer':
      return (
        <div style={{ ...style, display: 'flex', flexDirection: 'column', height: style.height ?? '100%', gap: 0 }}>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>{inner(block.body)}</div>
          <div
            style={{
              flexShrink: 0,
              borderTop: `1px solid ${color('#1E293B')}`,
              paddingTop: 8,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            {inner(block.footer)}
          </div>
        </div>
      )
    case 'segmented':
    case 'bottom_tabs':
      return (
        <div
          style={{
            ...style,
            display: 'flex',
            gap: 6,
            justifyContent: block.type === 'bottom_tabs' ? 'space-evenly' : undefined,
            padding: block.type === 'bottom_tabs' ? '6px 4px' : undefined,
            background:
              block.type === 'bottom_tabs' ? color('#152033') : style.background,
          }}
        >
          {block.items.map((item) => {
            const active = item.value === block.activeValue
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => fire(item.actions)}
                style={{
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  padding: '8px 10px',
                  borderRadius: block.type === 'bottom_tabs' ? 12 : 999,
                  background: active
                    ? color('#0EA5E9')
                    : color('#152033'),
                  color: active ? '#FFFFFF' : color('#94A3B8'),
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                {item.icon ? (
                  <IconGlyph
                    reference={item.icon}
                    size={16}
                    color={active ? '#FFFFFF' : color('#94A3B8')}
                  />
                ) : null}
                {item.label}
              </button>
            )
          })}
        </div>
      )
    case 'progress_ring': {
      const fraction = Math.max(0, Math.min(1, block.fraction))
      const circumference = 2 * Math.PI * 26
      return (
        <div style={{ ...style, display: 'flex', alignItems: 'center', gap: 12 }}>
          <svg width="64" height="64" viewBox="0 0 64 64">
            <circle cx="32" cy="32" r="26" fill="none" stroke={color('#1E293B')} strokeWidth="6" />
            <circle
              cx="32"
              cy="32"
              r="26"
              fill="none"
              stroke={color('#38BDF8')}
              strokeWidth="6"
              strokeDasharray={`${circumference * fraction} ${circumference}`}
              strokeLinecap="round"
              transform="rotate(-90 32 32)"
            />
          </svg>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span
              style={{
                ...caption,
                fontFamily: 'ui-monospace, monospace',
                fontSize: 18,
                color: color('#F8FAFC'),
              }}
            >
              {block.label}
            </span>
            <span style={caption}>{block.caption}</span>
          </div>
        </div>
      )
    }
    case 'text_field':
      return (
        <label style={{ ...style, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={caption}>{block.label}</span>
          <input
            value={String(variables[block.variable] ?? '')}
            placeholder={block.placeholder}
            onChange={(event) => onSetVariable(block.variable, event.target.value)}
            style={{
              borderRadius: 10,
              border: `1px solid ${color('#334155')}`,
              background: color('#152033'),
              color: color('#F8FAFC'),
              padding: '10px 12px',
              fontSize: 14,
            }}
          />
        </label>
      )
    case 'scan_chips': {
      const total = block.expected > 0 ? block.expected : Math.max(block.chunks.length, 1)
      return (
        <div style={{ ...style, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', gap: 4, width: '100%' }}>
            {Array.from({ length: total }, (_unused, index) => {
              const filled = index < block.chunks.length
              return (
                <div
                  key={index}
                  title={block.chunks[index] ?? ''}
                  style={{
                    flex: 1,
                    height: 8,
                    borderRadius: 8,
                    background: filled
                      ? color('#0EA5E9')
                      : color('#152033'),
                  }}
                />
              )
            })}
          </div>
          <span style={caption}>
            {block.chunks.length} / {block.expected || '?'}
          </span>
        </div>
      )
    }
    case 'qr_controls':
      return (
        <div style={{ ...style, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <button
            type="button"
            onClick={() => fire(block.prev)}
            disabled={block.index <= 1}
            style={{ ...controlButton(isDark), opacity: block.index <= 1 ? 0.45 : 1 }}
          >
            Previous
          </button>
          <span style={{ ...caption, fontFamily: 'ui-monospace, monospace', fontSize: 12 }}>
            {Math.max(1, block.index)} of {Math.max(1, block.count)}
          </span>
          <button
            type="button"
            onClick={() => fire(block.next)}
            disabled={block.index >= block.count}
            style={{ ...controlButton(isDark), opacity: block.index >= block.count ? 0.45 : 1 }}
          >
            Next
          </button>
        </div>
      )
    case 'fab':
      return (
        <div style={{ ...style, display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="button"
            onClick={() => fire(block.actions)}
            style={{
              borderRadius: 999,
              padding: '12px 18px',
              background: color('#0EA5E9'),
              color: '#FFFFFF',
              fontWeight: 700,
              fontSize: 12,
            }}
          >
            {block.label || '＋'}
          </button>
        </div>
      )
    case 'toast':
      if (!block.text.trim()) return null
      return (
        <div
          style={{
            ...style,
            background: color('#1E293B'),
            color: color('#E2E8F0'),
            borderRadius: 999,
            padding: '10px 16px',
            fontSize: 12,
          }}
        >
          {block.text}
        </div>
      )
    case 'inline_banner': {
      if (!block.text.trim()) return null
      const tone = block.tone.trim().toLowerCase()
      const tones: Record<string, { bg: string; fg: string }> = {
        success: { bg: '#0C1F14', fg: '#34D399' },
        warn: { bg: '#1A1200', fg: '#FBBF24' },
        warning: { bg: '#1A1200', fg: '#FBBF24' },
        error: { bg: '#3F1D24', fg: '#F87171' },
        danger: { bg: '#3F1D24', fg: '#F87171' },
        info: { bg: '#152033', fg: '#38BDF8' },
      }
      const palette = tones[tone] ?? tones.info
      return (
        <div
          style={{
            ...style,
            borderRadius: 10,
            padding: '10px 12px',
            fontSize: 12,
            background: color(palette.bg),
            color: color(palette.fg),
            border: `1px solid ${color('#1E293B')}`,
          }}
        >
          {block.text}
        </div>
      )
    }
    case 'camera_viewfinder':
      return (
        <div
          style={{
            ...style,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 220,
            gap: 14,
            borderRadius: 16,
            background: '#0F172A',
            color: '#E2E8F0',
            fontSize: 12,
            textAlign: 'center',
            padding: 16,
          }}
        >
          <div
            style={{
              width: '72%',
              height: 110,
              border: '2px solid rgba(56,189,248,0.85)',
              borderRadius: 12,
            }}
          />
          <span>{block.hint || 'Point the camera at the code'}</span>
        </div>
      )
    case 'form_modal':
    case 'bottom_sheet': {
      if (!block.visible) return null
      const sheet = block.type === 'bottom_sheet'
      return (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 50,
            display: 'flex',
            justifyContent: sheet ? 'flex-end' : 'center',
            alignItems: sheet ? 'stretch' : 'center',
            flexDirection: 'column',
            background: 'rgba(0,0,0,0.5)',
            padding: 16,
          }}
        >
          <div
            style={{
              ...style,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              maxHeight: '90%',
              borderRadius: sheet ? '20px 20px 0 0' : 20,
              padding: 14,
              background: color('#152033'),
              border: `1px solid ${color('#334155')}`,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: color('#F8FAFC') }}>
                {block.title}
              </span>
              <button type="button" onClick={() => fire(block.dismissActions)} style={controlButton(isDark)}>
                ✕
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto', minHeight: 0 }}>
              {inner(block.body)}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {block.secondaryLabel ? (
                <button type="button" onClick={() => fire(block.secondaryActions)} style={{ ...controlButton(isDark), flex: 1 }}>
                  {block.secondaryLabel}
                </button>
              ) : null}
              {block.primaryLabel ? (
                <button
                  type="button"
                  onClick={() => fire(block.primaryActions)}
                  style={{
                    flex: 1,
                    borderRadius: 10,
                    padding: '10px 12px',
                    background: color('#0EA5E9'),
                    color: '#FFFFFF',
                    fontSize: 12,
                    fontWeight: 700,
                  }}
                >
                  {block.primaryLabel}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      )
    }
    default:
      return null
  }
}

function controlButton(isDark: boolean): CSSProperties {
  return {
    borderRadius: 10,
    padding: '8px 12px',
    fontSize: 11,
    fontWeight: 600,
    background: color('#152033'),
    color: color('#94A3B8'),
    border: `1px solid ${color('#334155')}`,
  }
}

function ChartView({
  spec,
  isDark,
  style,
  surfaceHex,
  onSetVariable,
}: {
  spec: ChartSpec
  isDark: boolean
  style: CSSProperties
  surfaceHex?: string
  onSetVariable: (name: string, value: DivValue) => void
}) {
  const [chartType, setChartType] = useState<ChartSpec['chartType']>(spec.chartType)
  const [selected, setSelected] = useState<number | null>(null)
  useEffect(() => {
    setChartType(spec.chartType)
    setSelected(null)
  }, [spec.id, spec.chartType])

  const width = 280
  const height = Math.max(120, spec.heightDp - 60)
  const max = Math.max(1, ...spec.points.map((point) => point.value))
  const total = spec.points.reduce((sum, point) => sum + point.value, 0)
  const axis = color('#1E293B')
  const label = color('#94A3B8')

  const selectPoint = (index: number) => {
    setSelected(index)
    const point = spec.points[index]
    if (point && spec.selectionVar.startsWith('user.')) {
      onSetVariable(spec.selectionVar, `${point.label}: ${spec.valuePrefix}${point.value}${spec.valueSuffix}`)
    }
  }

  const body = (() => {
    if (chartType === 'donut' || chartType === 'pie') {
      const sum = spec.points.reduce((acc, point) => acc + point.value, 0) || 1
      let angle = -Math.PI / 2
      const radius = Math.min(width, height) / 2 - 4
      const cx = width / 2
      const cy = height / 2
      const inner = chartType === 'donut' ? radius * 0.55 : 0
      return (
        <svg width={width} height={height}>
          {spec.points.map((point, index) => {
            const slice = (point.value / sum) * Math.PI * 2
            const x1 = cx + radius * Math.cos(angle)
            const y1 = cy + radius * Math.sin(angle)
            const start = angle
            angle += slice
            const x2 = cx + radius * Math.cos(angle)
            const y2 = cy + radius * Math.sin(angle)
            const large = slice > Math.PI ? 1 : 0
            const ix1 = cx + inner * Math.cos(start)
            const iy1 = cy + inner * Math.sin(start)
            const ix2 = cx + inner * Math.cos(angle)
            const iy2 = cy + inner * Math.sin(angle)
            const d =
              inner > 0
                ? `M ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} L ${ix2} ${iy2} A ${inner} ${inner} 0 ${large} 0 ${ix1} ${iy1} Z`
                : `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} Z`
            return (
              <path
                key={point.id}
                d={d}
                fill={point.colorHex}
                stroke={selected === index ? '#FFFFFF' : color('#0B1120')}
                strokeWidth={selected === index ? 2 : 1}
                onClick={() => selectPoint(index)}
                style={{ cursor: 'pointer' }}
              />
            )
          })}
        </svg>
      )
    }
    const step = width / Math.max(1, spec.points.length)
    const points = spec.points.map((point, index) => ({
      x: step * index + step / 2,
      y: height - 18 - (point.value / max) * (height - 30),
      point,
    }))
    const path = points.map((entry, index) => `${index === 0 ? 'M' : 'L'} ${entry.x} ${entry.y}`).join(' ')
    return (
      <svg width={width} height={height}>
        <line x1={0} y1={height - 16} x2={width} y2={height - 16} stroke={axis} strokeWidth={1} />
        {chartType === 'bar'
          ? points.map((entry, index) => (
              <rect
                key={entry.point.id}
                x={entry.x - step * 0.3}
                y={entry.y}
                width={step * 0.6}
                height={Math.max(1, height - 16 - entry.y)}
                rx={3}
                fill={entry.point.colorHex}
                stroke={selected === index ? '#FFFFFF' : undefined}
                strokeWidth={selected === index ? 2 : undefined}
                onClick={() => selectPoint(index)}
                style={{ cursor: 'pointer' }}
              />
            ))
          : null}
        {chartType === 'area' ? (
          <path
            d={`${path} L ${points.at(-1)?.x ?? 0} ${height - 16} L ${points[0]?.x ?? 0} ${height - 16} Z`}
            fill={spec.accentHex}
            opacity={0.18}
          />
        ) : null}
        {chartType === 'line' || chartType === 'area' ? (
          <path d={path} fill="none" stroke={spec.accentHex} strokeWidth={2} />
        ) : null}
        {chartType !== 'bar'
          ? points.map((entry, index) => (
              <circle
                key={`${entry.point.id}-dot`}
                cx={entry.x}
                cy={entry.y}
                r={selected === index ? 5 : 3}
                fill={selected === index ? '#FFFFFF' : entry.point.colorHex}
                stroke={entry.point.colorHex}
                strokeWidth={2}
                onClick={() => selectPoint(index)}
                style={{ cursor: 'pointer' }}
              />
            ))
          : null}
      </svg>
    )
  })()

  const switchable: Array<{ type: ChartSpec['chartType']; label: string }> = [
    { type: 'bar', label: 'Bar' },
    { type: 'line', label: 'Line' },
    { type: 'area', label: 'Area' },
    { type: 'donut', label: 'Donut' },
  ]
  const activeSwitch = chartType === 'pie' ? 'donut' : chartType
  const selectedPoint = selected === null ? null : spec.points[selected]

  return (
    <div
      style={{
        ...style,
        background: color('#152033'),
        borderRadius: 14,
        padding: 12,
        border: `1px solid ${axis}`,
      }}
    >
      <div style={{ fontSize: 12, fontWeight: 700, color: color('#F8FAFC') }}>{spec.title}</div>
      <div style={{ fontSize: 10, color: label, marginBottom: 6 }}>{spec.subtitle}</div>
      {spec.allowTypeSwitch ? (
        <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
          {switchable.map((entry) => {
            const on = entry.type === activeSwitch
            return (
              <button
                key={entry.type}
                type="button"
                onClick={() => setChartType(entry.type)}
                style={{
                  flex: 1,
                  height: 30,
                  borderRadius: 8,
                  border: `1px solid ${on ? color('#0EA5E9') : axis}`,
                  background: on
                    ? color('#0EA5E9')
                    : color('#0B1120'),
                  color: on ? '#FFFFFF' : color('#94A3B8'),
                  fontSize: 10,
                  fontWeight: 700,
                }}
              >
                {entry.label}
              </button>
            )
          })}
        </div>
      ) : null}
      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        <Kpi label="TOTAL" value={`${spec.valuePrefix}${total}${spec.valueSuffix}`} tone={color('#38BDF8')} />
        <Kpi label="PEAK" value={`${spec.valuePrefix}${Math.max(0, ...spec.points.map((point) => point.value))}${spec.valueSuffix}`} tone={color('#34D399')} />
        {selectedPoint ? (
          <Kpi
            label="SELECTED"
            value={`${selectedPoint.label} ${spec.valuePrefix}${selectedPoint.value}${spec.valueSuffix}`}
            tone={color('#FBBF24')}
          />
        ) : null}
      </div>
      {body}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
        {spec.points.map((point, index) => (
          <button
            key={point.id}
            type="button"
            onClick={() => selectPoint(index)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              fontSize: 10,
              color: label,
              border: 'none',
              background: 'transparent',
              padding: 0,
              cursor: 'pointer',
            }}
          >
            <span style={{ width: 8, height: 8, borderRadius: 2, background: point.colorHex }} />
            {point.label} {spec.valuePrefix}
            {point.value}
            {spec.valueSuffix}
          </button>
        ))}
      </div>
    </div>
  )
}

function Kpi({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div style={{ flex: 1, borderRadius: 10, padding: '6px 8px', background: 'rgba(148,163,184,0.12)', minWidth: 0 }}>
      <div style={{ fontSize: 8, fontWeight: 700, letterSpacing: 0.6, color: '#64748B' }}>{label}</div>
      <div style={{ fontSize: 11, fontWeight: 700, color: tone, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {value}
      </div>
    </div>
  )
}

/** Native pickers speak ISO; cards speak the block's `format`. */
function toInputValue(value: string, mode: 'date' | 'time' | 'datetime'): string {
  if (!value) return ''
  if (mode === 'time') return value.slice(0, 5)
  if (mode === 'datetime') return `${value.slice(0, 10)}T${value.slice(11, 16) || '00:00'}`
  return value.slice(0, 10)
}

function formatPicked(raw: string, mode: 'date' | 'time' | 'datetime', pattern: string): string {
  if (!raw) return ''
  const [datePart, timePart] = raw.includes('T') ? raw.split('T') : ['', raw]
  const [year = '', month = '', day = ''] = datePart.split('-')
  const [hour = '', minute = ''] = timePart.split(':')
  const tokens: Record<string, string> = { yyyy: year, MM: month, dd: day, HH: hour, mm: minute }
  if (mode === 'time') return pattern.replace(/HH|mm/g, (token) => tokens[token] ?? token)
  if (mode === 'date') return pattern.replace(/yyyy|MM|dd/g, (token) => tokens[token] ?? token)
  return pattern.replace(/yyyy|MM|dd|HH|mm/g, (token) => tokens[token] ?? token)
}

/** Preview-only debounce handles, keyed by render path (the model is rebuilt each render). */
const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>()
