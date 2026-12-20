/** An error that carries the HTTP status the router should answer with. */
export class GatewayError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly data?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'GatewayError'
  }

  /** The name the previous h3-based gateway used; kept so callers and tests read the same. */
  get statusCode(): number {
    return this.status
  }
}

export function fail(status: number, message: string, data?: Record<string, unknown>): never {
  throw new GatewayError(status, message, data)
}
