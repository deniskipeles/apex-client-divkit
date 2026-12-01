import { divCard } from '@divkitframework/jsonbuilder'
import { escapeProof } from '../divkit/nav.ts'
import type { DivNode } from './div.ts'
import type { DivVariable } from './variables.ts'

export interface DivCard {
  card: {
    log_id: string
    variables: DivVariable[]
    states: Array<{ state_id: number; div: DivNode }>
  }
}

export interface CardOptions {
  logId: string
  variables: DivVariable[]
  states: Array<{ stateId?: number; div: DivNode }>
}

/**
 * `apex.workspace/1` cards are single-state DivKit documents.
 *
 * Each state body is cloned through `escapeProof` first: `divCard`'s
 * `escapeCard` backslash-escapes every plain string holding `@{`, which would
 * freeze expressions authored as raw strings (row cards, payload placeholders,
 * `nav` pages). The clone keeps `SafeDivExpression` instances and promotes
 * raw `@{…}` strings so the emitted JSON evaluates them like DivKit does.
 */
export const divKitCard = (opts: CardOptions): DivCard =>
  divCard({}, {
    log_id: opts.logId,
    variables: opts.variables,
    states: opts.states.map((state, index) => ({
      state_id: state.stateId ?? index,
      div: escapeProof(state.div) as DivNode,
    })),
  } as any) as unknown as DivCard

export const singleState = (div: DivNode): DivCard =>
  divKitCard({ logId: 'card', variables: [], states: [{ div }] })
