/**
 * The ApexKit sandbox globals the edge function uses.
 *
 * Declared here rather than imported: they are installed by the runtime, not by a module, and
 * `docs/scripting-engine/runtime-api.md` is the reference for every member.
 */
interface ApexRecord {
  id: string | number
  data?: Record<string, unknown>
  created?: string
  updated?: string
}

interface ApexListResult {
  items: ApexRecord[]
  total: number
}

interface ApexQueryOptions {
  page?: number
  per_page?: number
  limit?: number
  offset?: number
  sort?: string
  filter?: Record<string, unknown>
  expand?: string
  fields?: string
}

interface ApexDb {
  records: {
    list(collection: string, options?: ApexQueryOptions): Promise<ApexListResult>
    get(collection: string, id: string | number, expand?: string): Promise<ApexRecord | null>
    create(collection: string, data: Record<string, unknown>): Promise<{ id: string | number }>
    update(collection: string, id: string | number, data: Record<string, unknown>): Promise<ApexRecord>
    delete(collection: string, id: string | number): Promise<boolean>
    instantSearch(collection: string, query: string, limit?: number): Promise<unknown>
  }
  users: {
    get(email: string): Promise<{ id: string | number; email: string; role?: string; metadata?: Record<string, unknown> | null }>
    create(
      email: string,
      password: string,
      role?: string,
    ): Promise<{ id: string | number; email: string; role?: string; metadata?: Record<string, unknown> | null }>
  }
  collections: { list(): Promise<Array<{ id: string | number; name: string }>> }
  files: { list(limit?: number, offset?: number): Promise<unknown> }
  query(document: Record<string, unknown>): Promise<Array<Record<string, unknown>>>
}

interface ApexFiles {
  save(name: string, base64: string, mime?: string): Promise<{ id: string | number; filename: string; url: string }>
  read(filenameOrId: string): Promise<string>
  getSignedUrl(filenameOrId: string, ttlSeconds?: number): Promise<string>
  delete(filenameOrId: string): Promise<boolean>
}

interface ApexZip {
  create(entries: Record<string, string>, path?: string): Promise<string>
  extract(path: string, targetDir: string): Promise<string[]>
  inspect(path: string): Promise<unknown>
}

interface ApexUtil {
  uuid(): string
  slugify(text: string): string
  hash(data: string, algorithm?: string): Promise<string>
  hmac(data: string, key: string): Promise<string>
  randomHex(length: number): string
  sleep(ms: number): Promise<void>
  textEncode(text: string): Uint8Array
  textDecode(bytes: ArrayBuffer | ArrayBufferView): string
  hexEncode(bytes: ArrayBuffer | ArrayBufferView): string
  hexDecode(hex: string): Uint8Array
  base64Encode(text: string): string
  base64Decode(text: string): string
  base64EncodeBuffer(bytes: ArrayBuffer | ArrayBufferView): string
  base64DecodeBuffer(text: string): Uint8Array
}

interface ApexEnv {
  BASE_URL: string
  APP_URL: string
  get(key: string): string | null
  has(key: string): boolean
  list(): Record<string, string>
}

declare const $db: ApexDb
declare const $files: ApexFiles
declare const $zip: ApexZip
declare const $util: ApexUtil
declare const $env: ApexEnv
