/**
 * `tools://screen` — the browser half of `device.screen@1`.
 *
 * A page can genuinely hold the display awake (Screen Wake Lock API), so that operation runs
 * here for real. Screenshot and recording need a capture host and an encoder the browser does
 * not have, so they answer `unavailable` with a reason a card can render — never a path to a
 * file that was never written. The Android/iOS/desktop handlers make the same distinction.
 */

export type ScreenStatus = 'ok' | 'unavailable' | 'failed'

export interface ScreenOutcome {
  status: ScreenStatus
  message?: string
  data?: Record<string, unknown>
}

/** The platform part of keep-awake, injected so the operation is testable without a browser. */
export interface ScreenHost {
  /** Holds or releases the display lock; returns whether the platform applied the state. */
  setKeepAwake(enabled: boolean): Promise<boolean>
}

const LEVELS = ['screen', 'full', 'partial'] as const
const OPERATIONS = ['keep-awake', 'recording', 'screenshot', 'status'] as const

type WakeLockSentinel = { release(): Promise<void> }

interface WakeLockCapableNavigator {
  wakeLock?: { request(kind: 'screen'): Promise<WakeLockSentinel> }
}

/**
 * Screen Wake Lock needs a secure context and a visible page, so a hidden tab loses the lock.
 * A held sentinel is released before a new one is requested; releasing twice is a no-op.
 */
export const browserScreenHost: ScreenHost = (() => {
  let sentinel: WakeLockSentinel | null = null
  return {
    async setKeepAwake(enabled: boolean): Promise<boolean> {
      const wakeLock = (globalThis.navigator as WakeLockCapableNavigator | undefined)?.wakeLock
      if (!wakeLock) return false
      try {
        if (!enabled) {
          const held = sentinel
          sentinel = null
          await held?.release()
          return true
        }
        if (sentinel) await sentinel.release()
        sentinel = await wakeLock.request('screen')
        return true
      } catch {
        sentinel = null
        return false
      }
    },
  }
})()

/** Last state the host applied, so `status` answers without a second platform round trip. */
let enabled = false

export async function screen(
  operation: string,
  payload: Record<string, unknown>,
  host: ScreenHost = browserScreenHost,
): Promise<ScreenOutcome> {
  const op = (operation || str(payload.op) || 'status').toLowerCase()

  switch (op) {
    case 'keep-awake':
    case 'keep_awake':
    case 'keepawake':
    case 'wakelock':
    case 'enable':
    case 'on':
    case 'acquire':
    case 'hold':
    case 'disable':
    case 'off':
    case 'release':
    case 'drop':
    case 'toggle': {
      const requested = keepAwakeAction(op, payload)
      const target = requested === 'toggle' ? !enabled : requested === 'enable'
      const applied = await host.setKeepAwake(target)
      if (!applied) {
        return {
          status: 'unavailable',
          message: 'this browser cannot hold the display awake (Screen Wake Lock is unavailable)',
          data: { status: 'UNSUPPORTED', enabled },
        }
      }
      enabled = target
      return {
        status: 'ok',
        data: {
          status: target ? 'ENABLED' : 'DISABLED',
          enabled: target,
          level: str(payload.level) ?? str(payload.mode) ?? 'screen',
          timeout_ms: int(payload.timeout_ms, 0),
          tag: str(payload.tag) ?? 'apexkit:screen:keep-awake',
          applied: true,
          timestamp: Date.now(),
        },
      }
    }
    case 'status':
    case 'get_status':
    case 'capabilities':
      return {
        status: 'ok',
        data: {
          status: enabled ? 'ENABLED' : 'READY',
          enabled,
          recording: false,
          recording_id: null,
          screenshot_supported: false,
          recording_supported: false,
          supported_levels: [...LEVELS],
          supported_operations: [...OPERATIONS],
          timestamp: Date.now(),
        },
      }
    case 'screenshot':
    case 'screen-shot':
    case 'capture-screen':
    case 'capture_screen':
      return {
        status: 'unavailable',
        message: 'a browser page cannot capture the terminal screen; use the Android client',
        data: { status: 'UNSUPPORTED', screenshot_supported: false },
      }
    case 'recording':
    case 'record':
    case 'screen-recording':
    case 'screen_recording':
    case 'start-recording':
    case 'start_recording':
    case 'record-start':
    case 'stop-recording':
    case 'stop_recording':
    case 'record-stop':
      return {
        status: 'unavailable',
        message: 'a browser page cannot record the screen; use the Android client',
        data: { status: 'UNSUPPORTED', recording_supported: false },
      }
    default:
      return { status: 'failed', message: `unsupported screen operation '${op}'` }
  }
}

function keepAwakeAction(op: string, payload: Record<string, unknown>): 'enable' | 'disable' | 'toggle' {
  const explicit =
    op === 'keep-awake' || op === 'keep_awake' || op === 'keepawake' || op === 'wakelock'
      ? str(payload.action) ?? str(payload.subop) ?? str(payload.state) ?? 'enable'
      : op
  const action = explicit.toLowerCase()
  if (action === 'toggle') return 'toggle'
  return ['disable', 'off', 'release', 'drop', 'stop', 'false', '0'].includes(action)
    ? 'disable'
    : 'enable'
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function int(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}
