/**
 * A static {@link AgentDefinitionSource} over a fixed list — the simplest
 * possible definition provider for tests and fixtures.
 *
 * @module @dsh-ear/testing/test-agents
 */

import type { AgentDefinition, AgentDefinitionId } from '@dsh-ear/contracts'
import type { AgentDefinitionSource } from '@dsh-ear/core'

/**
 * @param definitions - the definitions the source serves.
 * @returns an {@link AgentDefinitionSource}.
 */
export function staticAgents(definitions: readonly AgentDefinition[]): AgentDefinitionSource {
  return {
    list: () => definitions,
    get: (id: AgentDefinitionId) => definitions.find((definition) => definition.id === id),
  }
}
