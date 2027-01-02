import { defineEventHandler } from 'h3'

import pkg from '../../../package.json' with { type: 'json' }

export default defineEventHandler(() => ({
  ok: true,
  runtime: 'nitro',
  preset: process.env.NITRO_PRESET || 'node-server',
  // The preview draws cards with the Compose-semantics port, so the version that matters is the
  // card builder's, not a DivKit runtime this app no longer loads.
  jsonbuilder: pkg.dependencies['@divkitframework/jsonbuilder'],
}))
