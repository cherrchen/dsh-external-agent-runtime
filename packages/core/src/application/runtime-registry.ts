/**
 * Runtime registry: the fixed set of {@link AgentRuntimePort}s the service was
 * composed with, keyed by runtime id. Duplicate ids are a composition error
 * and fail construction.
 *
 * @module @dsh-ear/core/application/runtime-registry
 */

import { RuntimeError } from '@dsh-ear/contracts'
import type { RuntimeId } from '@dsh-ear/contracts'
import type { AgentRuntimePort } from '../ports/agent-runtime.ts'

/** Id → port lookup with duplicate detection at construction. */
export class RuntimeRegistry {
  private readonly runtimes = new Map<RuntimeId, AgentRuntimePort>()

  /**
   * @param runtimes - every runtime adapter available to the service.
   * @throws {RuntimeError} `CONFLICT` when two runtimes share an id.
   */
  constructor(runtimes: readonly AgentRuntimePort[]) {
    for (const runtime of runtimes) {
      if (this.runtimes.has(runtime.id)) {
        throw new RuntimeError('CONFLICT', `duplicate runtime id: ${runtime.id}`, {
          details: { runtimeId: runtime.id },
        })
      }
      this.runtimes.set(runtime.id, runtime)
    }
  }

  /**
   * The port registered under `id`.
   * @param id - the runtime id.
   * @returns the port, or `undefined` when none is registered.
   */
  get(id: RuntimeId): AgentRuntimePort | undefined {
    return this.runtimes.get(id)
  }

  /** Every registered port, in registration order. */
  all(): readonly AgentRuntimePort[] {
    return [...this.runtimes.values()]
  }
}
