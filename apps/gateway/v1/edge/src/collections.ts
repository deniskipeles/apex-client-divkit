/**
 * The four collections the gateway stores its catalogue in.
 *
 * Data, not code: `scripts/deploy.mjs` creates them (and adds fields a stored schema predates)
 * before it uploads the script, and the tests read the same definition.
 */
export interface FieldDefinition {
  type: string
  required?: boolean
  unique?: boolean
  sql_indexed?: boolean
  auto?: boolean
}

export interface CollectionDefinition {
  name: string
  schema: { fields: Record<string, FieldDefinition> }
}

const APPS_COLLECTION = {
  name: 'apps',
  schema: {
    fields: {
      uid: { type: 'string', required: true, unique: true, sql_indexed: true, auto: false },
      name: { type: 'string', required: true, auto: false },
      description: { type: 'text', required: false, auto: false },
      version: { type: 'string', required: false, auto: false },
      schema_id: { type: 'string', required: false, auto: false },
      verified: { type: 'boolean', required: false, auto: false },
      manifest_id: { type: 'string', required: false, auto: false },
      workspace_key: { type: 'string', required: false, auto: false },
      webhooks: { type: 'json', required: false, auto: false },
      webhook_log: { type: 'json', required: false, auto: false },
      published_at: { type: 'string', required: false, auto: false },
      owner_id: { type: 'string', required: false, sql_indexed: true, auto: false },
      owner_email: { type: 'string', required: false, auto: false },
      expires_at: { type: 'string', required: false, auto: false },
      revoked: { type: 'boolean', required: false, auto: false },
      plan: { type: 'string', required: false, auto: false },
    },
  },
}

const SCHEMAS_COLLECTION = {
  name: 'json_schemas',
  schema: {
    fields: {
      app_id: { type: 'string', required: true, sql_indexed: true, auto: false },
      name: { type: 'string', required: true, auto: false },
      version: { type: 'string', required: true, auto: false },
      json_file: { type: 'string', required: true, auto: false },
      sha256: { type: 'string', required: true, auto: false },
      size: { type: 'number', required: false, auto: false },
      verified: { type: 'boolean', required: false, auto: false },
      verified_at: { type: 'string', required: false, auto: false },
      notes: { type: 'text', required: false, auto: false },
      uploaded_at: { type: 'string', required: false, auto: false },
    },
  },
}

const REQUESTS_COLLECTION = {
  name: 'workspace_requests',
  schema: {
    fields: {
      user_id: { type: 'string', required: true, sql_indexed: true, auto: false },
      email: { type: 'string', required: true, auto: false },
      name: { type: 'string', required: true, auto: false },
      slug: { type: 'string', required: false, auto: false },
      description: { type: 'text', required: false, auto: false },
      platform: { type: 'string', required: false, auto: false },
      status: { type: 'string', required: false, sql_indexed: true, auto: false },
      admin_note: { type: 'text', required: false, auto: false },
      app_uid: { type: 'string', required: false, auto: false },
      created_at: { type: 'string', required: false, auto: false },
      updated_at: { type: 'string', required: false, auto: false },
      decided_at: { type: 'string', required: false, auto: false },
    },
  },
}

const COMPLAINTS_COLLECTION = {
  name: 'complaints',
  schema: {
    fields: {
      user_id: { type: 'string', required: true, sql_indexed: true, auto: false },
      email: { type: 'string', required: true, auto: false },
      subject: { type: 'string', required: true, auto: false },
      message: { type: 'text', required: true, auto: false },
      category: { type: 'string', required: false, auto: false },
      severity: { type: 'string', required: false, auto: false },
      app_uid: { type: 'string', required: false, auto: false },
      status: { type: 'string', required: false, sql_indexed: true, auto: false },
      admin_note: { type: 'text', required: false, auto: false },
      created_at: { type: 'string', required: false, auto: false },
      updated_at: { type: 'string', required: false, auto: false },
    },
  },
}

export const COLLECTIONS = [
  APPS_COLLECTION,
  SCHEMAS_COLLECTION,
  REQUESTS_COLLECTION,
  COMPLAINTS_COLLECTION,
] as const satisfies readonly CollectionDefinition[]
