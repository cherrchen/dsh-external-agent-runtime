/**
 * Persistence Port: durable runtime identity, bindings and agent definitions.
 * Session transcripts are NOT stored here — the host owns its conversation
 * history; the runtime stores only what it needs to re-attach.
 *
 * @module @dsh-ear/core/ports/persistence
 */

import type { AgentDefinition, AgentDefinitionId, RuntimeBinding, RuntimeSessionId } from '@dsh-ear/contracts'

/** Durable store of runtime bindings. */
export interface BindingStore {
  get(sessionId: RuntimeSessionId): Promise<RuntimeBinding | undefined>
  list(): Promise<readonly RuntimeBinding[]>
  /**
   * Insert or replace a binding with optimistic concurrency.
   * @param binding - the new value; its `revision` must be `expectedRevision + 1` (or 0 for an insert).
   * @param expectedRevision - the revision the caller read, or `undefined` for an insert.
   * @throws RuntimeError `CONFLICT` when the stored revision differs (or the id exists on insert).
   */
  put(binding: RuntimeBinding, expectedRevision: number | undefined): Promise<void>
}

/** Source of configured agent definitions. */
export interface AgentDefinitionSource {
  list(): readonly AgentDefinition[]
  get(id: AgentDefinitionId): AgentDefinition | undefined
}
