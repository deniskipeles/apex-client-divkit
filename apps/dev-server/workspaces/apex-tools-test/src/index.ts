import {
  button, card, chart, container, divKitCard, expression, inlineBanner, intVar, jsonList,
  localDb, matchParent, metric, nav, navPop, navPush, palette, space, stringVar, text,
  type as ramp,
} from '../../core/kit/index.ts'
import type { DivNode } from '../../core/kit/div.ts'
import type { ToolCatalogEntry, WorkspaceDefinition } from '../../core/types.ts'
import { TOOL_MODULES } from '../../../tests/tools/index.ts'

const ACCENT = '#0EA5E9'

const baseVariables = [
  stringVar('user.workspace_title', 'APEX TOOLS'),
  stringVar('user.tools_status', 'Idle'),
  stringVar('user.tools_result', ''),
  stringVar('user.tools_error', ''),
  stringVar('user.samples_json', '[]'),
  intVar('user.samples_count', 0),
  stringVar('user.db_result', ''),
  stringVar('user.chart_json', '[]'),
]

// Tool modules re-declare the standard variables with empty defaults; the base
// defaults are more informative (`tools_status` starts as "Idle"), so they must
// win the merge — a hub metric would otherwise render an empty value.
const variables = [...new Map(
  [...TOOL_MODULES.flatMap((module) => module.variables), ...baseVariables]
    .map((variable) => [variable.name, variable]),
).values()]

const header = (title: string, subtitle: string) =>
  container({
    orientation: 'horizontal',
    spacing: space(2),
    padding: { left: space(4), top: space(8), right: space(4), bottom: space(2) },
    items: [
      button({ text: 'Back', actions: [navPop()], tone: 'secondary', width: { type: 'fixed', value: 80 }, height: space(10), size: ramp.small, id: 'btn_back' }),
      container({
        weight: 1,
        items: [
          text({ text: title, size: ramp.title, weight: 'bold' }),
          text({ text: subtitle, size: ramp.small, color: palette.textMuted }),
        ],
      }),
    ],
  })

const dbQuery = () => localDb('db.query', { collection: 'samples', order_by: 'id', limit: 50, output: { _json: 'user.samples_json' } })

/** The SQLite data plane is `local-db://op/*`, not a `tools://` capability. */
const localDbCard = container({
      spacing: space(2),
      padding: { bottom: space(4) },
      items: [
        header('Local DB', 'SQLite data plane: insert, query, count, delete'),
        container({
          padding: { left: space(4), right: space(4) },
          spacing: space(3),
          items: [
            card([
              text({ text: 'Last result', size: ramp.label, weight: 'bold', color: palette.textMuted }),
              text({ text: expression('user.db_result'), size: ramp.body, weight: 'bold', color: palette.accent }),
            ]),
            card([
              button({ text: 'Insert sample', actions: [localDb('db.insert', {
                collection: 'samples',
                data: { name: 'Probe item', note: 'inserted from card' },
                output: { id: 'user.db_result' },
              })], height: space(11), size: ramp.small, id: 'db_insert' }),
              button({ text: 'Query samples', actions: [dbQuery()], tone: 'secondary', height: space(11), size: ramp.small, id: 'db_query' }),
              button({ text: 'Count samples', actions: [localDb('db.count', { collection: 'samples', output: { count: 'user.samples_count' } })], tone: 'secondary', height: space(11), size: ramp.small, id: 'db_count' }),
              button({ text: 'Delete inserted', actions: [localDb('db.delete', {
                collection: 'samples',
                id: '@{user.db_result}',
                output: { deleted: 'user.db_result' },
              })], tone: 'danger', height: space(11), size: ramp.small, id: 'db_delete' }),
            ]),
          ],
        }),
      ],
    })

const dataViewsCard = container({
      spacing: space(2),
      padding: { bottom: space(4) },
      items: [
        header('Data views', 'Chart and list blocks fed by the live collection'),
        container({
          padding: { left: space(4), right: space(4) },
          spacing: space(3),
          items: [
            card([
              text({ text: 'Sample count', size: ramp.label, weight: 'bold', color: palette.textMuted }),
              text({ text: expression('user.samples_count'), size: ramp.display, weight: 'bold', color: palette.accent }),
              inlineBanner({ text: expression("user.tools_error == '' ? 'No errors' : user.tools_error"), tone: 'warn' }),
            ]),
            chart({ dataVar: 'user.chart_json', chartType: 'bar', height: space(40), id: 'samples_chart' }),
            jsonList({ dataVar: 'user.samples_json', titleKey: 'name', subtitleKey: 'note', id: 'samples_list' }),
            card([
              button({ text: 'Refresh samples', actions: [dbQuery()], height: space(11), size: ramp.small, id: 'data_refresh' }),
            ]),
          ],
        }),
      ],
    })

/** Icons resolve through the bundled Android catalog (`packages/contract/icons`); unknown names render as a fallback chip. */
const ICONS: Record<string, string> = {
  scan: 'scan',
  haptics: 'haptics',
  beeper: 'volume',
  camera: 'camera',
  files: 'folder',
  'image-manipulation': 'palette',
  embedding: 'memory',
  clipboard: 'copy',
  biometrics: 'fingerprint',
  crypto: 'shield',
  mobilenetv4: 'category',
  u2net: 'wand',
  push: 'bell',
  'offline-cache': 'cloud_off',
  'realtime-ws': 'signal',
  net: 'public',
  print: 'printer',
  codec: 'functions',
  'code-generate': 'qr',
  screen: 'smart_display',
}

const LABELS: Record<string, string> = {
  scan: 'Scanner',
  haptics: 'Haptics',
  beeper: 'Beeper',
  camera: 'Camera',
  files: 'Files',
  'image-manipulation': 'Image editing',
  embedding: 'Embedding',
  clipboard: 'Clipboard',
  biometrics: 'Biometrics',
  crypto: 'Web Crypto',
  mobilenetv4: 'Image classifier',
  u2net: 'Background removal',
  push: 'Push alerts',
  'offline-cache': 'Offline cache',
  'realtime-ws': 'Realtime channel',
  net: 'Network',
  print: 'Printer',
  codec: 'Codec',
  'code-generate': 'Code generator',
  screen: 'Screen',
}

const cards: { name: string; card: DivNode }[] = [
  { name: 'local_db', card: localDbCard },
  ...TOOL_MODULES.map((module) => ({ name: module.slug, card: module.card as DivNode })),
  { name: 'data_views', card: dataViewsCard },
]

const catalogEntries: ToolCatalogEntry[] = [
  { file: 'local_db', label: 'Local DB', icon: 'database', accent_color: ACCENT, subtitle: 'SQLite insert, query, count, delete' },
  ...TOOL_MODULES.map((module): ToolCatalogEntry => ({
    file: module.slug,
    label: LABELS[module.slug] ?? module.slug,
    icon: ICONS[module.slug] ?? 'build',
    accent_color: ACCENT,
    subtitle: module.usage.split('.')[0],
  })),
  { file: 'data_views', label: 'Data views', icon: 'chart', accent_color: ACCENT, subtitle: 'Chart and list blocks' },
]

/** Icon names for the hub tiles and catalog entries; catalog icons render real glyphs. */
const hubIcon = (name: string): string => ICONS[name] ?? (name === 'local_db' ? 'database' : 'analytics')

/** Splits a list into fixed-size groups for the hub tile grid. */
function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** A left-aligned tile button: icon + label, one half of the hub grid. */
const tile = (name: string, label: string, icon: string): DivNode =>
  button({
    text: label,
    actions: [navPush(name)],
    tone: 'secondary',
    icon,
    height: space(12),
    size: ramp.body,
    width: matchParent(),
    id: `nav_${name.replace(/[^a-z0-9]+/gi, '_')}`,
  })

/** Two tiles side by side; odd rows leave the second cell empty. */
const tileRow = (tiles: DivNode[]): DivNode =>
  container({
    orientation: 'horizontal',
    spacing: space(2),
    items: [
      container({ weight: 1, width: matchParent(), items: [tiles[0]] }),
      tiles.length > 1
        ? container({ weight: 1, width: matchParent(), items: [tiles[1]] })
        : container({ weight: 1, width: matchParent(), items: [] }),
    ],
  })

const sectionLabel = (label: string): DivNode =>
  text({ text: label.toUpperCase(), size: ramp.label, weight: 'bold', color: palette.textFaint, marginTop: space(2) })

const hubBody = container({
      spacing: space(2),
      padding: { bottom: space(4) },
      items: [
        container({
          padding: { left: space(4), top: space(8), right: space(4), bottom: space(1) },
          items: [
            text({ text: 'APEX TOOLS', size: ramp.display, weight: 'bold' }),
            container({
              items: [],
              width: { type: 'fixed', value: 44 },
              height: { type: 'fixed', value: 3 },
              background: ACCENT,
              radius: 2,
              margin: { top: space(1) },
            }),
            text({ text: 'Every capability, one card each', size: ramp.small, color: palette.textMuted, marginTop: space(2) }),
          ],
        }),
        container({
          orientation: 'horizontal',
          spacing: space(2),
          padding: { left: space(4), right: space(4) },
          items: [
            metric({ label: 'SAMPLES', value: expression('user.samples_count'), tone: palette.accent, width: matchParent(), id: 'metric_samples' }),
            metric({ label: 'STATUS', value: expression("user.tools_error == '' ? user.tools_status : 'Error'"), tone: expression("user.tools_error == '' ? '#F8FAFC' : '#F87171'"), width: matchParent(), id: 'metric_status' }),
          ],
        }),
        container({
          padding: { left: space(4), right: space(4), top: space(2) },
          spacing: space(2),
          items: [
            sectionLabel('Data plane'),
            button({
              text: 'Local DB',
              subtitle: 'SQLite insert · query · count · delete',
              actions: [navPush('local_db')],
              tone: 'primary',
              icon: 'database',
              height: space(12),
              size: ramp.body,
              id: 'nav_local_db',
            }),
            sectionLabel('Data views'),
            button({
              text: 'Data views',
              subtitle: 'Chart and list blocks fed by the live collection',
              actions: [navPush('data_views')],
              tone: 'secondary',
              icon: 'analytics',
              height: space(12),
              size: ramp.body,
              id: 'nav_data_views',
            }),
            sectionLabel('Native capabilities'),
            ...chunk(cards
              .filter((entry) => entry.name !== 'local_db' && entry.name !== 'data_views')
              .map((entry) => tile(entry.name, LABELS[entry.name] ?? entry.name, hubIcon(entry.name))), 2)
              .map((pair) => tileRow(pair)),
          ],
        }),
      ],
    })

const hub = divKitCard({
  logId: 'apex_tools_test_hub',
  variables,
  states: [{
    div: nav({
      initial: 'hub',
      cards: [
        { id: 'hub', div: hubBody },
        ...cards.map((entry) => ({ id: entry.name, div: entry.card })),
      ],
    }),
  }],
})

export const apexToolsTest: WorkspaceDefinition = {
  slug: 'apex-tools-test',
  manifestId: 'apex_tools_test',
  meta: {
    title: 'Apex Tools',
    subtitle: 'Capability conformance harness',
    terminal: 'TERM-TOOLS-01',
    accent: ACCENT,
    mode: 'NATIVE',
    capabilities: ['tools', 'sqlite', 'camera', 'bluetooth'],
    tools: {
      hapticVibration: true,
      hardwareBeeperAudio: true,
      cameraBarcodeScanner: true,
      clipboardAccess: true,
      backgroundAlertsPush: true,
      offlinePageCaching: true,
      realtimeEngineWsSse: true,
    },
    urls: { tunnel: 'https://apex-tools.local/', lan: 'http://192.168.1.30:8089', client_id: 'pk_test_apex_tools' },
    unread: 0,
  },
  hub,
  cards,
  catalog: {
    title: 'Harness',
    subtitle: 'One card per tool module, generated from the conformance contract.',
    entries: catalogEntries,
  },
  collections: [
    {
      file: 'samples.json',
      json: {
        id: 1,
        name: 'samples',
        schema: {
          fields: {
            name: { type: 'string', required: false, uid: 'samples_name' },
            note: { type: 'string', required: false, uid: 'samples_note' },
          },
        },
        seed: [
          { name: 'Probe item', note: 'seed' },
          { name: 'Second probe', note: 'seed' },
        ],
      },
    },
  ],
  targets: { android: true },
}
