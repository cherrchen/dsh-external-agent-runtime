/**
 * Unit tests for `installCreationVeto`: the fail-closed `agent/created`
 * listener that refuses native publication for sessions (or forks of
 * sessions) that carry an external binding.
 */

import { describe, expect, it } from 'vitest'
import { brandId } from '@dsh-ear/contracts'
import type { RuntimeBinding, RuntimeSessionId } from '@dsh-ear/contracts'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createFakeCordisContext } from '../support/fakes.ts'
import { ExternalAgent } from '../../src/agent/external-agent.ts'
import { installCreationVeto } from '../../src/lifecycle/veto.ts'

function binding(sessionId: string): RuntimeBinding {
  return {
    sessionId: brandId<RuntimeSessionId>(sessionId),
    runtimeId: brandId('acp'),
    agentDefinitionId: brandId('def-1'),
    cwd: '/work',
    resumeStrategy: 'resume',
    status: 'active',
    createdAt: 1,
    updatedAt: 1,
    revision: 0,
  } as RuntimeBinding
}

function fakeAgent(id: string, parentSession?: string) {
  return {
    id: SessionId(id),
    session: { header: parentSession === undefined ? {} : { parentSession: SessionId(parentSession) } },
  }
}

/** A seeded (fork/subagent) agent whose inherited prefix is `events`. */
function seededAgent(id: string, events: readonly { type: string; seq: number }[]) {
  return {
    id: SessionId(id),
    session: {
      header: { isSeeded: true },
      inheritedEventCount: events.length,
      snapshotEvents: () => events,
    },
  }
}

function bindingsWith(records: Record<string, RuntimeBinding>) {
  return {
    get: async (id: RuntimeSessionId) => records[String(id)],
    list: async () => Object.values(records),
    put: async () => {},
  }
}

describe('installCreationVeto', () => {
  it('refuses a native agent whose session id has a binding', async () => {
    const fake = createFakeCordisContext()
    const dispose = installCreationVeto(fake.ctx, bindingsWith({ 's-bound': binding('s-bound') }))
    const listener = fake.listeners.get('agent/created')?.[0]
    expect(listener).toBeDefined()
    await expect(listener?.({ agent: fakeAgent('s-bound') })).rejects.toThrow(
      /external-session binding exists/,
    )
    dispose()
  })

  it('refuses a native fork whose parent session has a binding', async () => {
    const fake = createFakeCordisContext()
    installCreationVeto(fake.ctx, bindingsWith({ 's-parent': binding('s-parent') }))
    const listener = fake.listeners.get('agent/created')?.[0]
    await expect(listener?.({ agent: fakeAgent('s-child', 's-parent') })).rejects.toThrow(
      /forks of external sessions are not supported/,
    )
  })

  it('passes unbound agents and unbound forks', async () => {
    const fake = createFakeCordisContext()
    installCreationVeto(fake.ctx, bindingsWith({ 's-bound': binding('s-bound') }))
    const listener = fake.listeners.get('agent/created')?.[0]
    await expect(listener?.({ agent: fakeAgent('s-free') })).resolves.toBeUndefined()
    await expect(listener?.({ agent: fakeAgent('s-child', 's-free-parent') })).resolves.toBeUndefined()
  })

  it('passes plugin-owned ExternalAgent instances even when bound', async () => {
    const fake = createFakeCordisContext()
    installCreationVeto(fake.ctx, bindingsWith({ 's-bound': binding('s-bound') }))
    const listener = fake.listeners.get('agent/created')?.[0]
    const external = Object.create(ExternalAgent.prototype) as object
    Object.defineProperty(external, 'id', { value: SessionId('s-bound') })
    await expect(listener?.({ agent: external })).resolves.toBeUndefined()
  })

  it('refuses a seeded agent whose inherited prefix carries an external record', async () => {
    const fake = createFakeCordisContext()
    // The fork child's own id has NO binding — only the copied prefix
    // reveals the external source (upstream never sets parentSession on forks).
    installCreationVeto(fake.ctx, bindingsWith({}))
    const listener = fake.listeners.get('agent/created')?.[0]
    const agent = seededAgent('s-fork', [
      { type: 'turn/start', seq: 0 },
      { type: 'plugin:dsh-ear/binding', seq: 1 },
      { type: 'plugin:dsh-ear/output', seq: 2 },
    ])
    await expect(listener?.({ agent })).rejects.toThrow(/forks of external sessions are not supported/)
    await expect(listener?.({ agent })).rejects.toThrow(/plugin:dsh-ear\/binding/)
  })

  it('passes a seeded agent whose inherited prefix has no external records', async () => {
    const fake = createFakeCordisContext()
    installCreationVeto(fake.ctx, bindingsWith({}))
    const listener = fake.listeners.get('agent/created')?.[0]
    const agent = seededAgent('s-native-fork', [
      { type: 'turn/start', seq: 0 },
      { type: 'plugin:other-plugin/record', seq: 1 },
      { type: 'turn/end', seq: 2 },
    ])
    await expect(listener?.({ agent })).resolves.toBeUndefined()
  })

  it('does not scan the own-event region of a non-seeded session', async () => {
    const fake = createFakeCordisContext()
    installCreationVeto(fake.ctx, bindingsWith({}))
    const listener = fake.listeners.get('agent/created')?.[0]
    // A resumed external session is non-seeded; its own log legitimately
    // holds plugin records — the binding check above is what guards it.
    const agent = {
      id: SessionId('s-resumed'),
      session: {
        header: { isSeeded: false },
        inheritedEventCount: 0,
        snapshotEvents: () => {
          throw new Error('must not scan non-seeded sessions')
        },
      },
    }
    await expect(listener?.({ agent })).resolves.toBeUndefined()
  })

  it('the disposer removes the listener', () => {
    const fake = createFakeCordisContext()
    const dispose = installCreationVeto(fake.ctx, bindingsWith({}))
    expect(fake.listeners.get('agent/created')).toHaveLength(1)
    dispose()
    expect(fake.listeners.get('agent/created') ?? []).toHaveLength(0)
  })
})
