import { crypto } from '@apex/pos-ui/android-runtime'
import { ServerTool } from '../ServerTool.ts'
import type { ToolOutcome } from '../types.ts'

// `tools://crypto` is stateless and byte-identical on both sides: the browser runtime and
// this tool call the same pure `crypto()` implementation over Web Crypto.

export class CryptoTool extends ServerTool {
  readonly id = 'crypto'
  readonly aliases = ['webcrypto', 'crypto.subtle', 'web.crypto']
  readonly operations = [
    'digest',
    'hmac',
    'hkdf',
    'pbkdf2',
    'encrypt',
    'decrypt',
    'sign',
    'verify',
    'derive_bits',
    'generate_key',
    'random',
    'random_uuid',
  ]

  async invoke(operation: string, payload: Record<string, unknown>): Promise<ToolOutcome> {
    const outcome = await crypto(operation, payload)
    return outcome.status === 'ok'
      ? this.ok(outcome.data)
      : this.failed(outcome.message, outcome.data)
  }
}
