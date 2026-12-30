import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WorkspaceMemoryDb, runActions, toRenderActions } from '@apex/pos-ui/android-runtime'
import { dispatchWorkspaceUrl } from '../client/src/workspace/toolRuntime'
import { cycles, groups, loans, members, transactions } from '../workspaces/chama-ledger/src/collections.ts'

/**
 * The contributions grid, driven through the shipped card's own refresh chain.
 *
 * The grid is data — one column per cycle, newest first — so nothing type-checks it: a stale
 * column or a wrong "paid" key shows up only as a cell that never turns green. This drives the
 * chain the card runs after every write, so the columns the register binds are the ones a cycle
 * list actually produces.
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

const chain = (logId: string) => {
  for (const node of nodes) {
    const actions = toRenderActions(node, {} as never)
    if (actions.some(({ node: action }) => action.log_id === logId)) return actions
  }
  throw new Error(`the register card has no node carrying ${logId}`)
}

const GRID_COLUMNS = 5

const gridVariables = (): Record<string, any> => {
  const variables: Record<string, any> = { 'chama.grid_paid_json': '[]' }
  for (let column = 1; column <= GRID_COLUMNS; column += 1) {
    variables[`chama.gc${column}_id`] = 'stale'
    variables[`chama.gc${column}_label`] = 'stale'
    variables[`chama.gc${column}_status`] = 'stale'
  }
  return variables
}

async function refreshGrid(db: WorkspaceMemoryDb, variables: Record<string, any>) {
  await runActions(chain('after_new_cycle_grid_c1') as never, {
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

describe('chama contributions grid', () => {
  it('puts the newest cycle in the first column and older cycles after it', async () => {
    const variables = gridVariables()
    await refreshGrid(chamaDb(), variables)

    expect(variables['chama.gc1_id']).toBe('cyc_3')
    expect(variables['chama.gc1_label']).toBe('Cycle 3 · Dec 2026')
    expect(variables['chama.gc2_id']).toBe('cyc_2')
    expect(variables['chama.gc3_id']).toBe('cyc_1')
  })

  it('leaves a column empty when there is no cycle behind it, so the card hides it', async () => {
    const variables = gridVariables()
    await refreshGrid(chamaDb(), variables)

    // Three seeded cycles, five columns: the trailing columns clear instead of keeping a cycle.
    expect(variables['chama.gc4_id']).toBe('')
    expect(variables['chama.gc5_id']).toBe('')
  })

  it('follows a cycle the operator adds: the new cycle becomes the first column', async () => {
    const db = chamaDb()
    const variables = gridVariables()
    await refreshGrid(db, variables)
    expect(variables['chama.gc1_id']).toBe('cyc_3')

    db.upsert('cycles', {
      group_id: 'grp_default',
      cycle_no: 4,
      label: 'Cycle 4 · Jan 2027',
      recipient_member_id: 'mem_1',
      recipient_name: 'Grace Wanjiku',
      due_date: '2027-01-31',
      due_date_label: '31 Jan 2027',
      expected_amount: 10000,
      status: 'pending',
      payout_transaction_id: '',
      paid_date: '',
    })
    await refreshGrid(db, variables)

    expect(variables['chama.gc1_label']).toBe('Cycle 4 · Jan 2027')
    expect(variables['chama.gc2_id']).toBe('cyc_3')
    expect(variables['chama.gc4_id']).toBe('cyc_1')
    expect(variables['chama.gc5_id']).toBe('')
  })

  it('keys every posted contribution the way a cell looks it up', async () => {
    const variables = gridVariables()
    await refreshGrid(chamaDb(), variables)

    const paid = String(variables['chama.grid_paid_json'])
    // The cell's needle: `'"cycle_member":"' + column id + ':' + member id + '"'`.
    expect(paid).toContain('"cycle_member":"cyc_3:mem_1"')
    expect(paid).toContain('"cycle_member":"cyc_3:mem_2"')
    expect(paid).not.toContain('"cycle_member":"cyc_3:mem_5"')
  })
})
