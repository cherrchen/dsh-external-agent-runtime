/**
 * Unit tests for `openBindingStore`/`DshBindingStore`: the optimistic
 * `expectedRevision` contract over a storage-domain `bindings` table,
 * serialized so get-check-put is atomic, plus domain open/close wiring.
 */

import { describe, expect, it } from 'vitest'
import { brandId, RuntimeError } from '@dsh-ear/contracts'
import type { AgentDefinitionId, RuntimeBinding, RuntimeId, RuntimeSessionId } from '@dsh-ear/contracts'
import type { Context } from '@deepseek-ai/cordis'
import { createFakeCordisContext } from '../support/fakes.ts'
import { openBindingStore } from '../../src/persistence/binding-store.ts'

function binding(sessionId: string, revision = 0): RuntimeBinding {
  return {
    sessionId: brandId<RuntimeSessionId>(sessionId),
    runtimeId: brandId<RuntimeId>('acp'),
    agentDefinitionId: brandId<AgentDefinitionId>('def-1'),
    cwd: '/work',
    resumeStrategy: 'resume',
    status: 'active',
    createdAt: 1,
    updatedAt: 1,
    revision,
  } as RuntimeBinding
}

/** In-memory `Domain`/`KvTable` stand-in covering what the store touches. */
function fakeDomain() {
  const records = new Map<string, RuntimeBinding>()
  let closed = 0
  const table = {
    get: (key: string) => records.get(key),
    entries: () => records.entries(),
    keys: () => records.keys(),
    get size() {
      return records.size
    },
    put: async (key: string, value: RuntimeBinding) => {
      records.set(key, value)
    },
    delete: async (key: string) => records.delete(key),
    deleteMany: async (keys: readonly string[]) => {
      let count = 0
      for (const key of keys) if (records.delete(key)) count += 1
      return count
    },
    update: async (key: string, fn: (current: RuntimeBinding) => RuntimeBinding) => {
      const next = fn(records.get(key) as RuntimeBinding)
      records.set(key, next)
      return next
    },
  }
  return {
    table: () => table,
    close: async () => {
      closed += 1
    },
    records,
    closedCount: () => closed,
  }
}

async function openedStore() {
  const fake = createFakeCordisContext()
  const domain = fakeDomain()
  const opened: unknown[] = []
  ;(fake.ctx as unknown as { storageDomain: unknown }).storageDomain = {
    open: async (spec: unknown) => {
      opened.push(spec)
      return domain
    },
  }
  const handle = await openBindingStore(fake.ctx as Context)
  return { handle, domain, opened }
}

describe('DshBindingStore', () => {
  it('opens the adapter domain once and closes it with the handle', async () => {
    const { handle, domain, opened } = await openedStore()
    expect(opened).toHaveLength(1)
    expect((opened[0] as { name: string }).name).toBe('dsh_ear')
    await handle.close()
    expect(domain.closedCount()).toBe(1)
  })

  it('creates a binding with expectedRevision undefined', async () => {
    const { handle } = await openedStore()
    const record = binding('s-1')
    await handle.store.put(record, undefined)
    expect(await handle.store.get(record.sessionId)).toEqual(record)
    expect(await handle.store.list()).toEqual([record])
  })

  it('rejects a second create for the same session', async () => {
    const { handle } = await openedStore()
    await handle.store.put(binding('s-1'), undefined)
    await expect(handle.store.put(binding('s-1', 1), undefined)).rejects.toMatchObject({
      code: 'CONFLICT',
    })
  })

  it('updates only when the stored revision matches', async () => {
    const { handle } = await openedStore()
    await handle.store.put(binding('s-1', 3), undefined)
    const updated = binding('s-1', 4)
    await handle.store.put(updated, 3)
    expect((await handle.store.get(updated.sessionId))?.revision).toBe(4)
    await expect(handle.store.put(binding('s-1', 5), 3)).rejects.toMatchObject({
      code: 'CONFLICT',
    })
  })

  it('rejects an update for a missing binding', async () => {
    const { handle } = await openedStore()
    await expect(handle.store.put(binding('ghost', 0), 0)).rejects.toMatchObject({
      code: 'CONFLICT',
    })
  })

  it('serializes concurrent writers so the check sees prior writes', async () => {
    const { handle } = await openedStore()
    const first = binding('s-1', 0)
    const second = binding('s-1', 1)
    // Both puts are issued without awaiting the first: the serialized chain
    // must still make the second observe the first's record.
    const results = await Promise.allSettled([
      handle.store.put(first, undefined),
      handle.store.put(second, undefined),
    ])
    expect(results[0]?.status).toBe('fulfilled')
    expect(results[1]?.status).toBe('rejected')
    expect((results[1] as PromiseRejectedResult).reason).toBeInstanceOf(RuntimeError)
    expect(await handle.store.get(first.sessionId)).toEqual(first)
  })

  it('a failed write does not poison the chain', async () => {
    const { handle } = await openedStore()
    await handle.store.put(binding('s-1'), undefined)
    await expect(handle.store.put(binding('s-1', 9), undefined)).rejects.toMatchObject({
      code: 'CONFLICT',
    })
    // A subsequent valid write still lands.
    await handle.store.put(binding('s-1', 1), 0)
    expect((await handle.store.get(brandId<RuntimeSessionId>('s-1')))?.revision).toBe(1)
  })
})
