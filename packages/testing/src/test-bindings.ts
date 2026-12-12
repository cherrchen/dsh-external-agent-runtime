/**
 * In-memory {@link BindingStore} for tests: a map with the same optimistic
 * concurrency rules as the port contract, plus an injectable put failure.
 *
 * @module @dsh-ear/testing/test-bindings
 */

import { RuntimeError, brandId } from '@dsh-ear/contracts'
import type { RuntimeBinding, RuntimeSessionId } from '@dsh-ear/contracts'
import type { BindingStore } from '@dsh-ear/core'

export class InMemoryBindingStore implements BindingStore {
  private readonly bindings = new Map<RuntimeSessionId, RuntimeBinding>()

  /** While set, every `put` throws it (simulates a persistence outage). */
  putError: RuntimeError | undefined

  /** Pre-seed a binding (e.g. a cold-resume fixture). */
  seed(binding: RuntimeBinding): void {
    this.bindings.set(binding.sessionId, binding)
  }

  /** Synchronous peek for assertions. */
  peek(sessionId: RuntimeSessionId): RuntimeBinding | undefined {
    return this.bindings.get(sessionId)
  }

  /** All stored bindings, insertion order. */
  snapshot(): readonly RuntimeBinding[] {
    return [...this.bindings.values()]
  }

  get(sessionId: RuntimeSessionId): Promise<RuntimeBinding | undefined> {
    return Promise.resolve(this.bindings.get(sessionId))
  }

  list(): Promise<readonly RuntimeBinding[]> {
    return Promise.resolve([...this.bindings.values()])
  }

  put(binding: RuntimeBinding, expectedRevision: number | undefined): Promise<void> {
    if (this.putError !== undefined) return Promise.reject(this.putError)
    const existing = this.bindings.get(binding.sessionId)
    const conflict = (message: string): RuntimeError =>
      new RuntimeError('CONFLICT', message, { details: { sessionId: binding.sessionId } })
    if (expectedRevision === undefined) {
      if (existing !== undefined || binding.revision !== 0) {
        return Promise.reject(conflict(`insert conflict for ${binding.sessionId}`))
      }
    } else {
      if (existing === undefined || existing.revision !== expectedRevision) {
        return Promise.reject(conflict(`revision conflict for ${binding.sessionId}`))
      }
      if (binding.revision !== expectedRevision + 1) {
        return Promise.reject(conflict(`bad revision for ${binding.sessionId}`))
      }
    }
    this.bindings.set(binding.sessionId, binding)
    return Promise.resolve()
  }
}

/** Brand a plain string as a session id for fixtures. */
export function testSessionId(value: string): RuntimeSessionId {
  return brandId<RuntimeSessionId>(value)
}
