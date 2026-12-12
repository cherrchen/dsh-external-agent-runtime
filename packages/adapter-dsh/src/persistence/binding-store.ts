/**
 * `BindingStore` over a storage-domain `bindings` table.
 *
 * Implements the optimistic `expectedRevision` contract from
 * `@dsh-ear/core`: `put(binding, undefined)` creates, `put(binding, rev)`
 * requires the stored record's revision to equal `rev`. All mutations run
 * through one serialized promise chain so the get-check-put sequence is
 * atomic with respect to every writer this store serves (the runtime
 * service is the only writer of this domain).
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import { RuntimeError } from '@dsh-ear/contracts'
import type { RuntimeBinding, RuntimeSessionId } from '@dsh-ear/contracts'
import type { BindingStore } from '@dsh-ear/core'
import { BINDING_TABLE, externalAgentDomain } from './domain.ts'

/** Opened domain handle plus the store facade the runtime service consumes. */
export interface OpenedBindingStore {
  readonly store: BindingStore
  /** Close the underlying domain; releases the single-open reservation. */
  close(): Promise<void>
}

/**
 * Open the binding domain on `ctx.storageDomain` and return the store.
 * The caller owns the returned handle's `close()` (wire it into a cordis
 * effect disposer).
 */
export async function openBindingStore(ctx: Context): Promise<OpenedBindingStore> {
  const domain = await ctx.storageDomain.open(externalAgentDomain)
  const store = new DshBindingStore(domain)
  return { store, close: () => store.close() }
}

class DshBindingStore implements BindingStore {
  private readonly bindings
  private chain: Promise<void> = Promise.resolve()

  constructor(private readonly domain: Domain<typeof externalAgentDomain>) {
    this.bindings = domain.table(BINDING_TABLE)
  }

  async get(sessionId: RuntimeSessionId): Promise<RuntimeBinding | undefined> {
    return this.bindings.get(sessionId)
  }

  async list(): Promise<readonly RuntimeBinding[]> {
    return [...this.bindings.entries()].map(([, binding]) => binding)
  }

  put(binding: RuntimeBinding, expectedRevision: number | undefined): Promise<void> {
    const run = this.chain.then(async () => {
      const current = this.bindings.get(binding.sessionId)
      if (expectedRevision === undefined) {
        if (current !== undefined) {
          throw new RuntimeError('CONFLICT', `binding for session ${binding.sessionId} already exists`)
        }
      } else if (current === undefined || current.revision !== expectedRevision) {
        throw new RuntimeError(
          'CONFLICT',
          `binding for session ${binding.sessionId} changed concurrently ` +
            `(expected revision ${expectedRevision}, found ${current?.revision ?? 'none'})`,
        )
      }
      await this.bindings.put(binding.sessionId, binding)
    })
    // Keep the chain alive even when a write fails; the failure still
    // propagates to this caller.
    this.chain = run.catch(() => {})
    return run
  }

  async close(): Promise<void> {
    await this.domain.close()
  }
}
