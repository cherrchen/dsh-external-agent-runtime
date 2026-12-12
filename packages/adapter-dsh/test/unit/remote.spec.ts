/**
 * Unit tests for `ExternalAgentRuntimeRemoteService`: the
 * `externalAgentRuntime` Remote namespace. Covers endpoint registration,
 * delegation to `ctx.externalAgentDsh`, and the RuntimeError → RemoteError
 * mapping.
 */

import { describe, expect, it } from 'vitest'
import { brandId, RuntimeError } from '@dsh-ear/contracts'
import type {
  AgentDefinitionId,
  ConfigOption,
  PermissionOutcome,
  RuntimeBinding,
  RuntimeSessionHandle,
  RuntimeSessionId,
} from '@dsh-ear/contracts'
import { remoteErrorOf, remoteMethods, RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { Context } from '@deepseek-ai/cordis'
import { createFakeCordisContext } from '../support/fakes.ts'
import { ExternalAgentRuntimeRemoteService } from '../../src/remote.ts'

const SIGNAL = new AbortController().signal

function binding(sessionId: string): RuntimeBinding {
  return {
    sessionId: brandId<RuntimeSessionId>(sessionId),
    runtimeId: brandId('acp'),
    agentDefinitionId: brandId<AgentDefinitionId>('def-1'),
    cwd: '/work',
    resumeStrategy: 'resume',
    status: 'active',
    createdAt: 1,
    updatedAt: 1,
    revision: 0,
  } as RuntimeBinding
}

function harness(
  options: {
    bindings?: RuntimeBinding[]
    sessions?: Map<string, RuntimeSessionHandle>
    runtimeError?: Error
    createError?: Error
    closeError?: Error
  } = {},
) {
  const fake = createFakeCordisContext()
  const calls = {
    created: [] as { agentId: string; cwd: string }[],
    probed: [] as string[],
    closed: [] as string[],
    configGet: [] as string[],
    configSet: [] as { sessionId: string; optionId: string; value: string }[],
    permission: [] as { sessionId: string; requestId: string; outcome: PermissionOutcome }[],
  }
  const agents = [
    {
      id: 'def-1',
      displayName: 'Agent One',
      runtimeId: 'acp',
      flavor: 'fixture',
      launch: { command: 'demo', args: ['private'], env: { TOKEN: 'private' } },
      runtimeOptions: { private: true },
    },
  ]
  const dsh = {
    runtime: {
      listAgents: () => agents,
      probeAgent: async (id: AgentDefinitionId) => {
        calls.probed.push(String(id))
        if (options.runtimeError !== undefined) throw options.runtimeError
        return { ok: true }
      },
      getSession: (id: RuntimeSessionId) => options.sessions?.get(String(id)),
    },
    createSession: async (request: { agentId: AgentDefinitionId; cwd: string }) => {
      calls.created.push({ agentId: String(request.agentId), cwd: request.cwd })
      if (options.createError !== undefined) throw options.createError
      return { session: { id: `dsh-${calls.created.length}` }, agent: {}, runtime: {} }
    },
    closeSession: async (id: unknown) => {
      calls.closed.push(String(id))
      if (options.closeError !== undefined) throw options.closeError
    },
    getBinding: async (id: unknown) =>
      (options.bindings ?? []).find((entry) => String(entry.sessionId) === String(id)),
    listBindings: async () => options.bindings ?? [],
  }
  ;(fake.ctx as unknown as Record<string, unknown>).externalAgentDsh = dsh
  const service = new ExternalAgentRuntimeRemoteService(fake.ctx as unknown as Context)
  return { fake, service, calls, dsh }
}

async function expectRemoteError(promise: Promise<unknown>, code: string): Promise<void> {
  try {
    await promise
    expect.unreachable(`expected RemoteError ${code}`)
  } catch (error) {
    expect(error).toBeInstanceOf(RemoteError)
    expect(remoteErrorOf(error)?.code).toBe(code)
  }
}

describe('ExternalAgentRuntimeRemoteService registration', () => {
  it('exposes every endpoint through the externalAgentRuntime namespace', () => {
    const { service } = harness()
    const methods = remoteMethods(service)
    expect(methods.map((marker) => marker.exportName ?? marker.method).sort()).toEqual([
      'closeSession',
      'configOptions',
      'createExternalSession',
      'getBinding',
      'listAgents',
      'listBindings',
      'probeAgent',
      'respondToPermission',
      'setConfigOption',
    ])
    expect(service.typertRemote.namespace).toBe('externalAgentRuntime')
    expect(service.typertRemote.serviceKey).toBe('externalAgentRuntimeRemote')
  })
})

describe('ExternalAgentRuntimeRemoteService delegation', () => {
  it('listAgents returns only public picker metadata', () => {
    const { service } = harness()
    expect(service.listAgents({}, SIGNAL)).toEqual([
      { id: 'def-1', displayName: 'Agent One', runtimeId: 'acp', flavor: 'fixture' },
    ])
  })

  it('probeAgent brands the id and maps runtime failures', async () => {
    const { service, calls } = harness()
    await service.probeAgent({ agentId: 'def-1' }, SIGNAL)
    expect(calls.probed).toEqual(['def-1'])

    const failing = harness({ runtimeError: new RuntimeError('UNSUPPORTED', 'nope') })
    await expectRemoteError(
      failing.service.probeAgent({ agentId: 'x' }, SIGNAL),
      'external-agent/unsupported',
    )
    const invalid = harness({ runtimeError: new RuntimeError('INVALID_INPUT', 'bad id') })
    await expectRemoteError(invalid.service.probeAgent({ agentId: 'x' }, SIGNAL), 'gateway/bad-request')
    const missing = harness({ runtimeError: new RuntimeError('NOT_FOUND', 'gone') })
    await expectRemoteError(missing.service.probeAgent({ agentId: 'x' }, SIGNAL), 'external-agent/not-found')
    const weird = harness({ runtimeError: new Error('boom') })
    await expectRemoteError(weird.service.probeAgent({ agentId: 'x' }, SIGNAL), 'gateway/internal')
  })

  it('createExternalSession delegates and returns the shared session id', async () => {
    const { service, calls } = harness()
    const value = await service.createExternalSession({ agentId: 'def-1', cwd: '/work' }, SIGNAL)
    expect(value).toEqual({ sessionId: 'dsh-1' })
    expect(calls.created).toEqual([{ agentId: 'def-1', cwd: '/work' }])
  })

  it('createExternalSession maps runtime failures onto RemoteError', async () => {
    const failing = harness({ createError: new RuntimeError('UNSUPPORTED', 'agent disabled') })
    await expectRemoteError(
      failing.service.createExternalSession({ agentId: 'def-1', cwd: '/w' }, SIGNAL),
      'external-agent/unsupported',
    )
    const weird = harness({ createError: new RuntimeError('RUNTIME_FAILED', 'spawn died') })
    await expectRemoteError(
      weird.service.createExternalSession({ agentId: 'def-1', cwd: '/w' }, SIGNAL),
      'gateway/internal',
    )
  })

  it('getBinding returns the binding or a typed not-found', async () => {
    const { service } = harness({ bindings: [binding('s-1')] })
    await expect(service.getBinding({ sessionId: 's-1' }, SIGNAL)).resolves.toMatchObject({
      sessionId: 's-1',
    })
    await expectRemoteError(service.getBinding({ sessionId: 's-x' }, SIGNAL), 'external-agent/not-found')
  })

  it('listBindings returns every persisted binding', async () => {
    const { service } = harness({ bindings: [binding('s-1'), binding('s-2')] })
    await expect(service.listBindings({}, SIGNAL)).resolves.toHaveLength(2)
  })

  it('configOptions requires a live runtime session', async () => {
    const { service } = harness()
    expect(() => service.configOptions({ sessionId: 'cold' }, SIGNAL)).toThrowError(RemoteError)

    const options: ConfigOption[] = [{ id: 'model', label: 'Model', kind: 'select', options: [] } as never]
    const calls_set: { id: string; value: string }[] = []
    const liveHandle = {
      configOptions: () => options,
      setConfigOption: async (id: string, value: string) => {
        calls_set.push({ id, value })
        return options
      },
      respondToPermission: () => {},
    }
    const withSession = harness({ sessions: new Map([['live-1', liveHandle as never]]) })
    expect(withSession.service.configOptions({ sessionId: 'live-1' }, SIGNAL)).toBe(options)
    await expect(
      withSession.service.setConfigOption({ sessionId: 'live-1', optionId: 'model', value: 'x' }, SIGNAL),
    ).resolves.toBe(options)
    expect(calls_set).toEqual([{ id: 'model', value: 'x' }])
    withSession.service.respondToPermission(
      { sessionId: 'live-1', requestId: 'req-1', outcome: { kind: 'selected', optionId: 'allow' } as never },
      SIGNAL,
    )
  })

  it('setConfigOption and respondToPermission map handle failures', async () => {
    const failing = {
      configOptions: () => [],
      setConfigOption: async () => {
        throw new RuntimeError('INVALID_STATE', 'config locked')
      },
      respondToPermission: () => {
        throw new RuntimeError('NOT_FOUND', 'request gone')
      },
    }
    const { service } = harness({ sessions: new Map([['live-1', failing as never]]) })
    // INVALID_STATE is outside the dedicated mapping: it collapses to internal.
    await expectRemoteError(
      service.setConfigOption({ sessionId: 'live-1', optionId: 'model', value: 'x' }, SIGNAL),
      'gateway/internal',
    )
    try {
      service.respondToPermission(
        { sessionId: 'live-1', requestId: 'req-1', outcome: { kind: 'cancelled' } },
        SIGNAL,
      )
      expect.unreachable('expected RemoteError')
    } catch (error) {
      expect(error).toBeInstanceOf(RemoteError)
      expect(remoteErrorOf(error)?.code).toBe('external-agent/not-found')
    }
  })

  it('closeSession delegates and maps failures', async () => {
    const { service, calls } = harness()
    await service.closeSession({ sessionId: 's-1' }, SIGNAL)
    expect(calls.closed).toEqual(['s-1'])

    const missing = harness({ closeError: new RuntimeError('NOT_FOUND', 'gone') })
    await expectRemoteError(
      missing.service.closeSession({ sessionId: 'x' }, SIGNAL),
      'external-agent/not-found',
    )
    const weird = harness({ closeError: new RuntimeError('TIMEOUT', 'hung') })
    await expectRemoteError(weird.service.closeSession({ sessionId: 'x' }, SIGNAL), 'gateway/internal')
  })
})
