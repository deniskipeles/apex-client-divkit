/** Everything the gateway reads from the environment, in one place. */
export interface GatewayEnv {
  apexkitUrl: string
  apexkitEmail: string
  apexkitPassword: string
  apexkitToken?: string
  adminToken: string
  workspaceKey?: string
  publicUrl?: string
  /** HMAC key for the session cookie; derived from the admin token when unset. */
  sessionSecret?: string
  /** Emails that always act as admins, whatever the ApexKit role says. */
  adminEmails: string[]
}

const trimUrl = (value: string | undefined) => (value ?? '').trim().replace(/\/+$/, '')

export function readEnv(source: Record<string, string | undefined> = {}): GatewayEnv {
  return {
    apexkitUrl: trimUrl(source.APEXKIT_URL) || 'http://127.0.0.1:8090',
    apexkitEmail: (source.APEXKIT_EMAIL ?? 'admin@apexkit.io').trim(),
    // ApexKit's documented first-run admin password; production sets its own.
    apexkitPassword: source.APEXKIT_PASSWORD ?? 'password',
    apexkitToken: source.APEXKIT_TOKEN?.trim() || undefined,
    adminToken: source.GATEWAY_ADMIN_TOKEN?.trim() ?? '',
    workspaceKey: source.APEX_WORKSPACE_KEY?.trim() || undefined,
    publicUrl: trimUrl(source.GATEWAY_PUBLIC_URL) || undefined,
    sessionSecret: source.SESSION_SECRET?.trim() || undefined,
    adminEmails: (source.GATEWAY_ADMIN_EMAILS ?? '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  }
}
