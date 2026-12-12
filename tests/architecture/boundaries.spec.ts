/**
 * Workspace boundary tests for `scripts/check-architecture.mjs`.
 *
 * The positive case runs the checker against THIS repository — the real
 * `architecture.rules.json` and the real `packages/` tree — so a boundary
 * regression fails here, not in review. The negative cases run it against the
 * fixture mini-workspaces under `fixtures/`, each seeded with exactly one
 * violation, proving every rule actually fires.
 */

import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkWorkspace } from '../../scripts/check-architecture.mjs'

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const FIXTURES = fileURLToPath(new URL('./fixtures', import.meta.url))

/** Fixture directory names, each expected to produce violations. */
const NEGATIVE_CASES = readdirSync(FIXTURES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort()

describe('the real workspace', () => {
  it('holds every boundary in architecture.rules.json', () => {
    const violations = checkWorkspace(REPO_ROOT)
    expect(
      violations.map((v) => `${v.rule}: ${v.file}: ${v.message}`),
      'architecture boundary violations',
    ).toEqual([])
  })
})

describe('fixture mini-workspaces', () => {
  it('covers every rule the checker implements', () => {
    // Guard against a fixture silently rotting into a pass: each directory
    // must exist and produce at least one violation of a KNOWN rule name.
    const knownRules = new Set([
      'allowed-workspace-deps',
      'forbidden-external',
      'deep-import',
      'relative-escape',
      'undeclared-dependency',
      'workspace-cycle',
    ])
    for (const name of NEGATIVE_CASES) {
      const violations = checkWorkspace(join(FIXTURES, name))
      expect(violations.length, `${name} must produce violations`).toBeGreaterThan(0)
      for (const violation of violations) {
        expect(knownRules.has(violation.rule), `${name}: unknown rule ${violation.rule}`).toBe(true)
      }
    }
    expect(NEGATIVE_CASES.length).toBeGreaterThanOrEqual(6)
  })

  it.each(NEGATIVE_CASES)('%s fires the rule it was seeded for', (name) => {
    const violations = checkWorkspace(join(FIXTURES, name))
    const rules = new Set(violations.map((v) => v.rule))
    // Each fixture is seeded for exactly one rule; extra violations of the
    // same rule are fine, violations of OTHER rules mean the fixture drifted.
    expect(rules.size, `${name} fired unexpected rules: ${[...rules].join(', ')}`).toBe(1)
    const [rule] = rules
    const expected = {
      'allowed-workspace-deps': 'allowed-workspace-deps',
      'forbidden-external': 'forbidden-external',
      'deep-import': 'deep-import',
      'relative-escape': 'relative-escape',
      'undeclared-dependency': 'undeclared-dependency',
      'workspace-cycle': 'workspace-cycle',
    }[name]
    expect(rule, `${name} should fire ${expected}`).toBe(expected)
  })
})
