import { ownerPos } from '../apex-kiosk/index.ts'
import type { WorkspaceDefinition } from '../core/types.ts'

/**
 * A client-specific POS that inherits the owner workspace's data on first run.
 *
 * The bundle is the same surface as `owner_pos`; only the identity and the migration contract
 * differ. The handset copies records, rewrites sandbox paths and skips the source's demo seeds
 * once, then never touches them again (`_workspace_migrations` is the guard).
 */
export const client1Pos: WorkspaceDefinition = {
  ...ownerPos,
  slug: 'client-1-pos',
  manifestId: 'client_1_pos',
  meta: {
    ...ownerPos.meta,
    title: 'Client 1 POS',
    subtitle: 'POS, stock & handoff · migrated',
    urls: {
      ...ownerPos.meta.urls,
      updates: { slug: 'client-1-pos' },
    },
    version: { major: 1, minor: 0, patch: 0 },
    migration: {
      from: ['owner_pos'],
      mode: 'once_if_empty',
      replace_seeds: true,
      copy_files: true,
      retire_source: 'keep',
      collection_map: {
        inventory: 'inventory',
        orders: 'orders',
        order_lines: 'order_lines',
      },
    },
  },
}
