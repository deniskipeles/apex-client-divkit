import { ServerTool, booleanOf, numberOf, text } from '../ServerTool.ts'
import { workspaceKey } from '../types.ts'
import type { ToolContext, ToolOutcome } from '../types.ts'

// `tools://realtime` — SSE streams and WebSocket sessions on the Node preset.
//
// Node 22 ships a global `WebSocket`, and `fetch` exposes the response body as a
// stream, so both transports are real here. The static preset has no API route at
// all, so the client falls back to its local implementation.
//
// Cleartext is gated exactly like the device (`RealtimeAccessPolicy` in
// `engine/tools/impl/RealtimeTool.kt`): a `ws://`/`http://` target needs
// `allow_cleartext` **and** a loopback / RFC1918 / link-local host.

interface Session {
  socket: WebSocket
  inbox: string[]
  state: 'CONNECTING' | 'CONNECTED' | 'CLOSED'
}

const SESSIONS = new Map<string, Session>()

function isPrivateHost(host: string): boolean {
  const name = host.trim().replace(/^\[|\]$/g, '').toLowerCase()
  if (name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local')) return true
  if (name === '::1' || name.startsWith('fe80:') || name.startsWith('fc') || name.startsWith('fd')) return true
  const parts = name.split('.')
  if (parts.length !== 4) return false
  const octets = parts.map((part) => Number(part))
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return false
  return (
    octets[0] === 127 ||
    octets[0] === 10 ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && octets[1] === 168) ||
    (octets[0] === 169 && octets[1] === 254)
  )
}

function refusal(target: URL, allowCleartext: boolean): string | null {
  if (target.protocol === 'wss:' || target.protocol === 'https:') return null
  if (!allowCleartext) {
    return `cleartext ${target.protocol}// refused — pass allow_cleartext=true for a LAN host, or use TLS`
  }
  if (!isPrivateHost(target.hostname)) {
    return `cleartext ${target.protocol}//${target.hostname} refused — only loopback, RFC1918 and link-local hosts may use cleartext`
  }
  return null
}

function parseTarget(raw: string): URL | null {
  try {
    const url = new URL(raw)
    return ['ws:', 'wss:', 'http:', 'https:'].includes(url.protocol) ? url : null
  } catch {
    return null
  }
}

function parseHeaders(raw: unknown): Record<string, string> {
  if (typeof raw !== 'string' || raw.trim().length === 0) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).map(([key, value]) => [key, String(value)]),
    )
  } catch {
    return {}
  }
}

export class RealtimeTool extends ServerTool {
  readonly id = 'realtime-ws'
  readonly aliases = [
    'realtime_ws',
    'network.realtime',
    'network.realtime@1',
    'realtime',
    'ws',
    'wss',
    'sse',
    'socket',
  ]
  readonly operations = ['sse', 'connect', 'send', 'receive', 'close', 'status']

  async invoke(
    operation: string,
    payload: Record<string, unknown>,
    context: ToolContext,
  ): Promise<ToolOutcome> {
    const key = (name: string | null) => `${workspaceKey(context)}:${name ?? ''}`
    switch (operation || 'status') {
      case 'sse':
      case 'stream':
      case 'events':
      case 'subscribe':
        return this.stream(payload)
      case 'connect':
      case 'open':
      case 'ws':
      case 'socket':
      case 'wss':
        return this.connect(payload, key)
      case 'send':
      case 'publish':
      case 'emit':
        return this.send(payload, key)
      case 'receive':
      case 'read':
      case 'drain':
      case 'next':
        return this.receive(payload, key)
      case 'close':
      case 'disconnect':
      case 'stop':
        return this.close(payload, key)
      case 'status':
      case 'state':
      case 'list':
      case 'channels':
        return this.status(payload, key)
      default:
        return this.refuse('UNSUPPORTED', `realtime-ws/${operation} is not supported`)
    }
  }

  private async stream(payload: Record<string, unknown>): Promise<ToolOutcome> {
    const raw = text(payload.url) ?? text(payload.endpoint) ?? text(payload.target)
    if (!raw) return this.failed('missing url argument', { status: 'FAILED' })
    const target = parseTarget(raw)
    if (!target) return this.failed('url must be http(s):// or ws(s)://', { status: 'FAILED' })
    const blocked = refusal(target, booleanOf(payload.allow_cleartext) === true)
    if (blocked) return this.failed(blocked, { status: 'FAILED' })

    const maxEvents = Math.min(Math.max(numberOf(payload.max_events) ?? 1, 1), 500)
    const timeoutMs = Math.max(numberOf(payload.timeout_ms) ?? 10_000, 100)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const events: Array<{ event: string; data: string; id?: string }> = []
    try {
      const response = await fetch(target, {
        headers: { Accept: 'text/event-stream', ...parseHeaders(payload.headers) },
        signal: controller.signal,
      })
      if (!response.body) return this.failed('response carried no body', { status: 'FAILED' })
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let event = 'message'
      let id: string | undefined
      let data: string[] = []
      const flush = () => {
        if (data.length === 0) return
        events.push({ event, data: data.join('\n'), ...(id ? { id } : {}) })
        event = 'message'
        id = undefined
        data = []
      }
      while (events.length < maxEvents) {
        const chunk = await reader.read()
        if (chunk.done) break
        buffer += decoder.decode(chunk.value, { stream: true })
        let newline = buffer.indexOf('\n')
        while (newline >= 0) {
          const line = buffer.slice(0, newline).replace(/\r$/, '')
          buffer = buffer.slice(newline + 1)
          if (line === '') flush()
          else if (line.startsWith(':')) {
            // keep-alive comment
          } else if (line.startsWith('event:')) event = line.slice(6).trim()
          else if (line.startsWith('id:')) id = line.slice(3).trim()
          else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
          newline = buffer.indexOf('\n')
        }
        if (events.length >= maxEvents) break
      }
      flush()
      await reader.cancel().catch(() => undefined)
    } catch (error) {
      if (events.length === 0) {
        return this.failed(error instanceof Error ? error.message : 'stream failed', { status: 'FAILED' })
      }
    } finally {
      clearTimeout(timer)
    }

    return this.ok({
      status: 'SUCCESS',
      op: 'sse',
      channel: text(payload.channel) ?? target.toString(),
      connection_state: 'CLOSED',
      event_count: events.length,
      events: JSON.stringify(events),
    })
  }

  private async connect(
    payload: Record<string, unknown>,
    key: (name: string | null) => string,
  ): Promise<ToolOutcome> {
    const raw = text(payload.url) ?? text(payload.endpoint) ?? text(payload.target)
    if (!raw) return this.failed('missing url argument', { status: 'FAILED' })
    const target = parseTarget(raw)
    if (!target || (target.protocol !== 'ws:' && target.protocol !== 'wss:')) {
      return this.failed('realtime connect needs a ws:// or wss:// url — use op=sse for a stream', {
        status: 'FAILED',
      })
    }
    const blocked = refusal(target, booleanOf(payload.allow_cleartext) === true)
    if (blocked) return this.failed(blocked, { status: 'FAILED' })

    const channel = text(payload.channel) ?? target.toString()
    const timeoutMs = Math.max(numberOf(payload.timeout_ms) ?? 10_000, 100)
    const sessionKey = key(channel)

    // The WHATWG WebSocket has no per-request headers; `headers` only applies to `sse`.
    const socket = new WebSocket(target.toString())
    const session: Session = { socket, inbox: [], state: 'CONNECTING' }
    SESSIONS.set(sessionKey, session)
    socket.addEventListener('message', (message: { data: unknown }) => {
      session.inbox.push(typeof message.data === 'string' ? message.data : String(message.data))
    })
    socket.addEventListener('close', () => {
      session.state = 'CLOSED'
    })

    const opened = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs)
      socket.addEventListener('open', () => {
        clearTimeout(timer)
        resolve(true)
      })
      socket.addEventListener('error', () => {
        clearTimeout(timer)
        resolve(false)
      })
    })
    if (!opened) {
      SESSIONS.delete(sessionKey)
      socket.close()
      return this.failed(`could not open ${channel} within ${timeoutMs}ms`, {
        status: 'FAILED',
        connection_state: 'DISCONNECTED',
      })
    }
    session.state = 'CONNECTED'
    return this.ok({
      status: 'CONNECTED',
      op: 'connect',
      channel,
      connection_state: 'CONNECTED',
      secure: target.protocol === 'wss:',
    })
  }

  private send(payload: Record<string, unknown>, key: (name: string | null) => string): ToolOutcome {
    const channel = text(payload.channel)
    const session = this.session(channel, key)
    if (!session || session.state !== 'CONNECTED') return this.notConnected(channel)
    const message = text(payload.message) ?? text(payload.data) ?? text(payload.payload)
    if (message === null) return this.failed('missing message argument', { status: 'FAILED' })
    session.socket.send(message)
    return this.ok({
      status: 'SENT',
      op: 'send',
      channel: channel ?? '',
      connection_state: 'CONNECTED',
      bytes_sent: Buffer.byteLength(message, 'utf8'),
    })
  }

  private receive(payload: Record<string, unknown>, key: (name: string | null) => string): ToolOutcome {
    const channel = text(payload.channel)
    const session = this.session(channel, key)
    if (!session) return this.notConnected(channel)
    const max = Math.min(Math.max(numberOf(payload.max_messages) ?? 1, 1), 200)
    const messages = session.inbox.splice(0, max)
    const closed = session.state === 'CLOSED'
    if (closed) SESSIONS.delete(key(channel))
    return this.ok({
      status: closed ? 'CLOSED' : 'SUCCESS',
      op: 'receive',
      channel: channel ?? '',
      connection_state: closed ? 'DISCONNECTED' : 'CONNECTED',
      message_count: messages.length,
      messages: JSON.stringify(messages),
    })
  }

  private close(payload: Record<string, unknown>, key: (name: string | null) => string): ToolOutcome {
    const channel = text(payload.channel)
    const session = this.session(channel, key)
    if (!session) return this.notConnected(channel)
    SESSIONS.delete(key(channel))
    session.socket.close()
    return this.ok({
      status: 'DISCONNECTED',
      op: 'close',
      channel: channel ?? '',
      connection_state: 'DISCONNECTED',
    })
  }

  private status(payload: Record<string, unknown>, key: (name: string | null) => string): ToolOutcome {
    const channel = text(payload.channel)
    const prefix = key(null)
    const names = [...SESSIONS.keys()]
      .filter((entry) => entry.startsWith(prefix))
      .map((entry) => entry.slice(prefix.length))
    const state = channel
      ? this.session(channel, key)?.state === 'CONNECTED'
        ? 'CONNECTED'
        : 'DISCONNECTED'
      : names.length > 0
        ? 'CONNECTED'
        : 'DISCONNECTED'
    return this.ok({
      status: 'SUCCESS',
      op: 'status',
      channel: channel ?? names[0] ?? '',
      connection_state: state,
      channels: JSON.stringify(names),
      channel_count: names.length,
    })
  }

  private session(channel: string | null, key: (name: string | null) => string): Session | null {
    if (channel) return SESSIONS.get(key(channel)) ?? null
    const prefix = key(null)
    for (const [entry, session] of SESSIONS) {
      if (entry.startsWith(prefix)) return session
    }
    return null
  }

  private notConnected(channel: string | null): ToolOutcome {
    return this.failed(
      `realtime channel '${channel ?? ''}' is not connected — call op=connect with a ws:// url first`,
      { status: 'FAILED', connection_state: 'DISCONNECTED' },
    )
  }
}
