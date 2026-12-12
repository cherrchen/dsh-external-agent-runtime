/**
 * Agent registry: read-through access to the {@link AgentDefinitionSource}
 * the service was composed with. Lookups that must succeed throw `NOT_FOUND`;
 * `find` stays non-throwing for callers that branch on absence.
 *
 * @module @dsh-ear/core/application/agent-registry
 */

import { RuntimeError } from '@dsh-ear/contracts'
import type { AgentDefinition, AgentDefinitionId } from '@dsh-ear/contracts'
import type { AgentDefinitionSource } from '../ports/persistence.ts'

/** Definition lookup over a {@link AgentDefinitionSource}. */
export class AgentRegistry {
  /**
   * @param source - where agent definitions live (plugin storage, fixtures…).
   */
  constructor(private readonly source: AgentDefinitionSource) {}

  /** Every known definition. */
  list(): readonly AgentDefinition[] {
    return this.source.list()
  }

  /**
   * The definition for `id`.
   * @param id - the agent definition id.
   * @returns the definition.
   * @throws {RuntimeError} `NOT_FOUND` when no definition has this id.
   */
  get(id: AgentDefinitionId): AgentDefinition {
    const definition = this.source.get(id)
    if (definition === undefined) {
      throw new RuntimeError('NOT_FOUND', `unknown agent definition: ${id}`, {
        details: { agentDefinitionId: id },
      })
    }
    return definition
  }

  /**
   * The definition for `id`, or `undefined` when absent.
   * @param id - the agent definition id.
   */
  find(id: AgentDefinitionId): AgentDefinition | undefined {
    return this.source.get(id)
  }
}
