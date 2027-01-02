import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WorkspaceMemoryDb, runActions, toRenderActions } from '@apex/pos-ui/android-runtime'
import { dispatchWorkspaceUrl } from '../client/src/workspace/toolRuntime'
import { cycles, groups, loans, members, transactions } from '../workspaces/chama-ledger/src/collections.ts'
import { membersListQuery, membersSearchQuery } from '../workspaces/chama-ledger/src/queries.ts'

/**
 * The member pickers: a form names a member from the register's own list, never a typed id.
 *
 * The row a picker renders is a `json_list` row card, so its actions are Dispatch's to run and
 * nothing type-checks them: this drives the shipped rows for both the ledger entry form and the
 * loan form, so a picker that writes the wrong variable fails here instead of on a device.
 */
const card = (name: string) =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, '..', 'client', 'public', 'workspaces', 'chama-ledger', 'tools', name), 'utf8'),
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

/** The row card of the picker whose list is fed by `dataVar`. */
const pickerRow = (document: Record<string, unknown>, dataVar: string) => {
  for (const node of collect(document)) {
    if (node.custom_type !== 'json_list') continue
    const props = node.custom_props as Record<string, unknown>
    if (props.data_var !== dataVar) continue
    return props.row_card as Record<string, unknown>
  }
  throw new Error(`no picker list fed by ${dataVar}`)
}

const host = (db: WorkspaceMemoryDb, variables: Record<string, any>) => ({
  getVariables: () => variables,
  setVariable(name: string, value: unknown) {
    variables[name] = value
  },
  async dispatchUrl(url: string, payload: unknown) {
    const report = await dispatchWorkspaceUrl(url, (payload ?? {}) as Record<string, unknown>, {}, { db })
    Object.assign(variables, report.updates)
  },
})

const pick = async (
  db: WorkspaceMemoryDb,
  document: Record<string, unknown>,
  dataVar: string,
  member: Record<string, unknown>,
  variables: Record<string, any> = {},
) => {
  const row = pickerRow(document, dataVar)
  await runActions(toRenderActions(row, member as never), host(db, variables) as never)
  return variables
}

describe('chama member pickers', () => {
  it('writes the member id and name into the ledger entry form', async () => {
    const variables = await pick(chamaDb(), card('chama_ledger.json'), 'chama.tx_member_json', {
      id: 'mem_3',
      name: 'Amina Hassan',
      member_no: 'CH-003',
      phone: '0722 000 003',
    })

    expect(variables['chama.new_tx_member_id']).toBe('mem_3')
    // The ledger form shows a payee name too; a picked member fills it.
    expect(variables['chama.new_tx_party']).toBe('Amina Hassan')
    expect(variables['chama.tx_member_open']).toBe('closed')
  })

  it('writes the member into the loan form', async () => {
    const variables = await pick(chamaDb(), card('chama_loans.json'), 'chama.loan_member_json', {
      id: 'mem_2',
      name: 'Daniel Kiprop',
      member_no: 'CH-002',
      phone: '0722 000 002',
    })

    expect(variables['chama.form_loan_member_id']).toBe('mem_2')
    expect(variables['chama.form_loan_party']).toBe('Daniel Kiprop')
    expect(variables['chama.loan_member_open']).toBe('closed')
  })

  it('offers a club-wide row that clears the ledger member', async () => {
    const document = card('chama_ledger.json')
    const nodes = collect(document)
    const none = nodes.find((node) => {
      const actions = Array.isArray(node.actions) ? (node.actions as Record<string, unknown>[]) : []
      return actions.some((action) => action.log_id === 'tx_member_none_id')
    })
    expect(none, 'the ledger picker offers a club-wide row').toBeDefined()

    const variables = { 'chama.new_tx_member_id': 'mem_3', 'chama.tx_member_open': 'open' }
    await runActions(toRenderActions(none as never, {} as never), host(chamaDb(), variables) as never)
    expect(variables['chama.new_tx_member_id']).toBe('')
    expect(variables['chama.tx_member_open']).toBe('closed')
  })

  it('lists every active member and narrows the list while typing', async () => {
    const db = chamaDb()
    const all = await dispatchWorkspaceUrl(
      'local-db://op/db.query',
      { ...membersListQuery('active'), output: { _json: 'chama.test_list', _count: 'chama.test_count' } } as never,
      {},
      { db },
    )
    const everyone = JSON.parse(String(all.updates['chama.test_list'])) as Array<Record<string, unknown>>
    expect(everyone.length).toBeGreaterThan(1)

    const narrowed = await dispatchWorkspaceUrl(
      'local-db://op/db.query',
      { ...membersSearchQuery('Amina'), output: { _json: 'chama.test_list', _count: 'chama.test_count' } } as never,
      {},
      { db },
    )
    const matches = JSON.parse(String(narrowed.updates['chama.test_list'])) as Array<Record<string, unknown>>
    expect(matches.map((row) => row.name)).toEqual(['Amina Hassan'])
  })
})
