/**
 * Web mirror of the capability registry (packages/contract/tools.json, docs/tools.md).
 * Canonical ids and aliases are read from the contract instead of being restated here, so the
 * dashboard cannot advertise a capability set the handsets do not have.
 */
import { capabilities } from '@apex/contract';

export interface Handler {
  capability: string;
  requiredPermissions?: string[];
  invoke(args: Record<string, string>, ctx: { workspaceId: string }): Promise<unknown>;
}

export const ALIASES: Record<string, string[]> = Object.fromEntries(
  capabilities.map((capability) => [capability.id, [...capability.aliases]]),
);

export class TerminalRegistry {
  private handlers = new Map<string, Handler>();

  register(handler: Handler): TerminalRegistry {
    this.handlers.set(handler.capability, handler);
    for (const alias of ALIASES[handler.capability] ?? []) this.handlers.set(alias, handler);
    return this;
  }

  resolve(capability: string): Handler | undefined {
    return this.handlers.get(capability);
  }

  manifest(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const key of this.handlers.keys()) out[key] = 1;
    return out;
  }
}
