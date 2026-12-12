/**
 * Compatibility flavors: optional per-harness adjustments selected by
 * `AgentDefinition.flavor`. The generic path must work with NO flavor; a
 * flavor only exists when real-agent validation proved a needed quirk.
 *
 * @module @dsh-ear/adapter-acp/flavors
 */

import type { AgentLaunchSpec, RuntimeFailure } from '@dsh-ear/contracts'
import type { ErrorContext } from '../protocol/errors.ts'

/** Optional adjustments one named flavor can apply. */
export interface AcpFlavor {
  /** Flavor id matched against `AgentDefinition.flavor`. */
  readonly id: string
  /**
   * Adjust the launch spec before spawn (extra args, env, command rewrite).
   * Return the spec to use; return `undefined` fields untouched by omission.
   */
  adjustLaunch?(launch: AgentLaunchSpec): AgentLaunchSpec
  /**
   * Map a wire/SDK error to a failure BEFORE the default classification.
   * Return `undefined` to fall through to the standard mapping.
   */
  mapError?(error: unknown, context: ErrorContext): RuntimeFailure | undefined
}

/** Built-in flavors. Empty in M2: no quirk was proven necessary yet. */
export const ACP_FLAVORS: readonly AcpFlavor[] = []

/** Resolve the flavor for a definition; `undefined` means the generic path. */
export function resolveFlavor(
  flavors: readonly AcpFlavor[] | undefined,
  flavorId: string | undefined,
): AcpFlavor | undefined {
  if (flavorId === undefined) return undefined
  const all = [...ACP_FLAVORS, ...(flavors ?? [])]
  return all.find((flavor) => flavor.id === flavorId)
}
