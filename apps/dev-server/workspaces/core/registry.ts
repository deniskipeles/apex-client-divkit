import { acmePos } from '../acme-pos/index.ts'
import { ownerPos } from '../apex-kiosk/index.ts'
import { client1Pos } from '../client-1-pos/index.ts'
import { customerPos } from '../customer-pos/index.ts'
import { motorbike } from '../motorbike/index.ts'
import { chamaLedger } from '../chama-ledger/index.ts'
import { kinyoziManagement } from '../kinyozi-management/index.ts'
import type { WorkspaceDefinition } from './types.ts'

/**
 * Every workspace the generator owns. Order is the order of `workspaces/index.json` and the
 * append order for `demo/workspaces.json`.
 */
export const WORKSPACES: WorkspaceDefinition[] = [
  motorbike,
  ownerPos,
  client1Pos,
  customerPos,
  chamaLedger,
  kinyoziManagement,
  acmePos,
]

export function workspaceBySlug(slug: string): WorkspaceDefinition | undefined {
  return WORKSPACES.find((workspace) => workspace.slug === slug)
}
