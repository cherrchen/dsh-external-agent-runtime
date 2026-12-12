/**
 * Pure contributed-tool naming: registration-name validation, contributor-id
 * sanitization, and exposed-name derivation with deterministic collision
 * suffixes. The exposed name is what a harness sees; the mapping back to a
 * `ContributedToolId` is kept per endpoint generation by the tool authority.
 *
 * @module @dsh-ear/core/domain/tool-names
 */

/** The contract name pattern every contributed tool must match. */
export const TOOL_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/

/** Maximum length of an exposed tool name (harness-facing limit). */
export const EXPOSED_NAME_MAX_LENGTH = 64

/**
 * Whether a contributed tool name satisfies the contract pattern.
 * @param name - the candidate name.
 */
export function isValidToolName(name: string): boolean {
  return TOOL_NAME_PATTERN.test(name)
}

/**
 * Reduce a contributor id to characters a tool name may contain; every other
 * character becomes `_`.
 * @param contributorId - the contributor's branded id.
 */
export function sanitizeContributorId(contributorId: string): string {
  return contributorId.replace(/[^A-Za-z0-9_-]/g, '_')
}

/**
 * The unsuffixed exposed name for one tool: `<sanitized contributor>__<name>`,
 * truncated to {@link EXPOSED_NAME_MAX_LENGTH}.
 * @param contributorId - the owning contributor's id.
 * @param name - the contributed tool name.
 */
export function exposedNameBase(contributorId: string, name: string): string {
  return `${sanitizeContributorId(contributorId)}__${name}`.slice(0, EXPOSED_NAME_MAX_LENGTH)
}

export interface ExposedNameEntry {
  /** Stable identity used as the collision-resolution key. */
  readonly key: string
  readonly contributorId: string
  readonly name: string
}

/**
 * Assign unique exposed names to a set of tools published on one endpoint.
 * Entries keep their input order; the first claimant of a base name keeps it,
 * later collisions get `_2`, `_3`, … suffixes while staying within
 * {@link EXPOSED_NAME_MAX_LENGTH}.
 * @param entries - the tools to name, in publish order.
 * @returns a map from entry key to exposed name.
 */
export function resolveExposedNames(entries: readonly ExposedNameEntry[]): Map<string, string> {
  const taken = new Set<string>()
  const resolved = new Map<string, string>()
  for (const entry of entries) {
    const base = exposedNameBase(entry.contributorId, entry.name)
    let candidate = base
    for (let suffix = 2; taken.has(candidate); suffix += 1) {
      const marker = `_${suffix}`
      candidate = `${base.slice(0, EXPOSED_NAME_MAX_LENGTH - marker.length)}${marker}`
    }
    taken.add(candidate)
    resolved.set(entry.key, candidate)
  }
  return resolved
}
