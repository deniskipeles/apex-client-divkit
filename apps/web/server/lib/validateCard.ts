export interface CardValidation {
  ok: boolean
  errors: string[]
}

interface DivKitCard {
  log_id?: unknown
  states?: Array<{ div?: unknown }>
}

/**
 * Validates the DivKit envelope a tenant publishes: the card root, its log id and one or more
 * states, each carrying a component tree.
 *
 * Component types are DivKit's own. The server does not police them: DivKit renders the standard
 * nodes and routes `type: "custom"` blocks to the host's factories, so an unknown `custom_type`
 * degrades to nothing on device rather than rejecting the publish.
 */
export function validateCard(divkit: unknown): CardValidation {
  const errors: string[] = []
  if (typeof divkit !== 'object' || divkit === null) {
    return { ok: false, errors: ['divkit must be an object'] }
  }

  const card = (divkit as { card?: DivKitCard }).card
  if (typeof card !== 'object' || card === null) {
    return { ok: false, errors: ['card is required'] }
  }
  if (typeof card.log_id !== 'string' || card.log_id.length === 0) {
    errors.push('card.log_id is required')
  }
  if (!Array.isArray(card.states) || card.states.length === 0) {
    errors.push('card.states must be a non-empty array')
    return { ok: errors.length === 0, errors }
  }

  card.states.forEach((state, index) => {
    if (typeof state?.div !== 'object' || state.div === null) {
      errors.push(`card.states[${index}].div is required`)
    }
  })

  return { ok: errors.length === 0, errors }
}
