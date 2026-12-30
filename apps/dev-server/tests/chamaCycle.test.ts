import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WorkspaceMemoryDb, runActions, toRenderActions } from '@apex/pos-ui/android-runtime'
import { dispatchWorkspaceUrl } from '../client/src/workspace/toolRuntime'
import { cycles, groups, loans, members, transactions } from '../workspaces/chama-ledger/src/collections.ts'

/**
 * The register's cycle modal, driven through the shipped card's own action lists.
 *
 * The bundle is the thing the handset renders, so a chain that opens the modal, picks a
 * recipient or saves the cycle is exactly what a tap runs — nothing here mirrors the card by
 * hand, which is how the modal could drift back to a form that saves nothing.
 */
const card = JSON.parse(
  readFileSync(
    join(import.meta.dirname, '..', 'client', 'public', 'workspaces', 'chama-ledger', 'tools', 'chama_register.json'),
    'utf8',
  ),
) as Record<string, unknown>

const chamaDb = () => new WorkspaceMemoryDb([groups, members, cycles, loans, transactions] as never)

const collect = (node: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] => {
  if (Array.isArray(node)) {
    node.forEach((child) => collect(child, out))
  } else if (node && typeof node === 'object') {
    out.push(node as Record<string, unknown>)
    Object.values(node as Record<string, unknown>).forEach((child) => collect(child, out))
  }
  return out
}

const nodes = collect(card)

const chain = (logId: string, row: Record<string, unknown> = {}) => {
  for (const node of nodes) {
    const actions = toRenderActions(node, row as never)
    if (actions.some(({ node: action }) => action.log_id === logId)) return actions
  }
  throw new Error(`the register card has no node carrying ${logId}`)
}

const seedVariables = (): Record<string, any> => ({
  'chama.cycles_json': '[]',
  'chama.cycles_count': 0,
  'chama.members_json': '[]',
  'chama.show_cycle_modal': 'closed',
  'chama.cycle_no': 1,
  'chama.cycle_label': '',
  'chama.cycle_recipient_id': '',
  'chama.cycle_recipient_name': '',
  'chama.cycle_due_date': '',
  'chama.cycle_due_label': '',
  'chama.cycle_amount': '10000',
  'chama.cycle_error': '',
  'chama.cycle_save_ok': false,
  'chama.last_cycle_id': '',
  'chama.currency': 'KES',
  'chama.active_cycle_id': 'cyc_3',
})

async function run(db: WorkspaceMemoryDb, logId: string, variables: Record<string, any>, row = {}) {
  await runActions(chain(logId, row) as never, {
    getVariables: () => variables,
    setVariable(name: string, value: unknown) {
      variables[name] = value
    },
    async dispatchUrl(url: string, payload: unknown) {
      const result = await dispatchWorkspaceUrl(url, (payload ?? {}) as Record<string, unknown>, {}, { db })
      Object.assign(variables, result.updates)
    },
  } as never)
}

describe('chama register: new cycle', () => {
  it('opens the modal on the next cycle number with a name filled in', async () => {
    const variables = seedVariables()
    variables['chama.cycles_count'] = 3

    await run(chamaDb(), 'open_cycle_modal', variables)

    expect(variables['chama.show_cycle_modal']).toBe('open')
    expect(variables['chama.cycle_no']).toBe(4)
    expect(variables['chama.cycle_label']).toBe('Cycle 4')
  })

  it('records the cycle the operator filled in', async () => {
    const db = chamaDb()
    const variables = seedVariables()
    variables['chama.cycles_count'] = 3

    await run(db, 'open_cycle_modal', variables)
    await run(db, 'pick_cycle_recipient_id', variables, { id: 'mem_2', name: 'Daniel Kiprop', member_no: 'CHM-002' })
    variables['chama.cycle_due_date'] = '2027-01-31'
    variables['chama.cycle_amount'] = '12000'
    await run(db, 'save_cycle_upsert', variables)

    const rows = db.query('cycles')
    expect(rows).toHaveLength(4)
    const created = rows.find((row) => String(row.cycle_no) === '4')
    expect(created).toBeTruthy()
    expect(created?.label).toBe('Cycle 4')
    expect(created?.recipient_name).toBe('Daniel Kiprop')
    expect(created?.recipient_member_id).toBe('mem_2')
    expect(created?.due_date).toBe('2027-01-31')
    expect(Number(created?.expected_amount)).toBe(12000)
    expect(created?.status).toBe('pending')
    expect(variables['chama.show_cycle_modal']).toBe('closed')
    expect(variables['chama.cycle_error']).toBe('')
  })

  it('keeps the modal open and explains why when the cycle cannot be saved', async () => {
    const db = chamaDb()
    const variables = seedVariables()

    await run(db, 'open_cycle_modal', variables)
    // No name, no recipient, no due date: the card refuses to store a half-filled cycle.
    variables['chama.cycle_label'] = ''
    await run(db, 'save_cycle_upsert', variables)

    expect(db.query('cycles')).toHaveLength(3)
    expect(variables['chama.cycle_save_ok']).toBe(false)
    expect(variables['chama.cycle_error']).toBe('Name, recipient, due date and pot are required')
    expect(variables['chama.show_cycle_modal']).toBe('open')
  })
})
