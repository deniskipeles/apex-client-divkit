/**
 * Ambient declarations for the ApexKit sandbox and its ESM imports.
 *
 * `gateway.ts` runs in QuickJS, which has no type checker and no package manager: the `https://`
 * imports resolve at run time, and the `$`-prefixed globals are installed by the runtime before
 * the module is evaluated. This file exists so `tsc --noEmit` can still check our own code.
 */
declare module 'https://*'

interface BufferConstructor {
  from(input: Uint8Array | ArrayBuffer): { toString(encoding: string): string }
  from(input: string, encoding: string): Uint8Array
}

declare const Buffer: BufferConstructor

declare const $db: {
  records: {
    list(collection: string, options?: Record<string, unknown>): Promise<{ items: unknown[]; total: number }>
    get(collection: string, id: string): Promise<unknown | null>
    create(collection: string, data: Record<string, unknown>): Promise<{ id: string | number }>
    update(collection: string, id: string, data: Record<string, unknown>): Promise<unknown>
    delete(collection: string, id: string): Promise<unknown>
  }
  users: {
    create(email: string, password: string, role: string): Promise<{ id: string | number; email?: string }>
  }
}

declare const $files: {
  save(name: string, base64: string, mime?: string): Promise<{ id: string | number; url: string; filename: string }>
  read(filenameOrId: string): Promise<string>
  delete(filenameOrId: string): Promise<boolean>
}

declare const $env: {
  get(key: string): Promise<string | null>
  has(key: string): Promise<boolean>
  BASE_URL: string
}

declare const $util: {
  sleep(ms: number): Promise<void>
  uuid(): string
}

declare module 'node:crypto' {
  interface Hash {
    update(data: Uint8Array | string): Hash
    digest(): Uint8Array
    digest(encoding: 'hex'): string
  }
  interface Hmac {
    update(data: string): Hmac
    digest(encoding: 'hex'): string
  }
  export function createHash(algorithm: string): Hash
  export function createHmac(algorithm: string, key: string): Hmac
  export function randomBytes(size: number): Uint8Array & { toString(encoding: 'hex'): string }
}
