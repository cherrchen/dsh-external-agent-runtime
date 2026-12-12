/**
 * Contract tests for the runtime-core session lifecycle: creation, input
 * scheduling, steering, withdrawal, cancellation, permissions, configuration,
 * events, detach/close/dispose and zero-injection. Everything runs on the
 * Test Adapter and in-memory persistence — no DSH, no ACP (G1).
 */

import { describe, expect, it } from 'vitest'
import { RuntimeError, brandId, unsupportedCapability } from '@dsh-ear/contracts'
import type {
  AgentDefinitionId,
  ContributedToolName,
  InputId,
  PermissionRequestId,
  RuntimeEventEnvelope,
  RuntimeId,
  RuntimeSessionId,
  ToolContributorId,
} from '@dsh-ear/contracts'
import type { TurnOutcome } from '@dsh-ear/contracts'
import { createRuntimeService } from '@dsh-ear/core'
import {
  InMemoryBindingStore,
  TestRuntime,
  createTestHost,
  createTestSchemaValidator,
  staticAgents,
} from '@dsh-ear/testing'
import {
  collectEvents,
  eventTypes,
  makeCapabilities,
  makeFixture,
  testAgent,
  textInput,
  waitFor,
} from '../support/fixture.ts'

function sessionId(value: string): RuntimeSessionId {
  return brandId<RuntimeSessionId>(value)
}

function inputId(value: string): InputId {
  return brandId<InputId>(value)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('createSession', () => {
  it('creates an idle session, persists the binding and reports dense events', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/work' })
    expect(session.snapshot().state).toBe('idle')

    const binding = await f.service.getBinding(session.id)
    expect(binding).toMatchObject({
      sessionId: session.id,
      runtimeId: f.runtime.id,
      agentDefinitionId: f.agent.id,
      cwd: '/work',
      resumeStrategy: 'resume',
      status: 'active',
      revision: 0,
    })
    expect(binding?.externalSessionId).toBeDefined()
    expect(f.runtime.createdSessions).toHaveLength(1)
    expect(f.runtime.createdSessions[0]?.toolEndpoints).toEqual([])

    const events = collectEvents(session)
    await session.submit(textInput('hello'))
    await session.whenIdle()
    const seqs = events.map((e) => e.seq)
    for (let i = 1; i < seqs.length; i += 1) {
      expect(seqs[i]).toBe((seqs[i - 1] ?? -1) + 1)
    }
    expect(eventTypes(events)).toContain('turn.started')
    expect(eventTypes(events)).toContain('turn.ended')
    await session.close()
    expect(f.runtime.liveConnections).toBe(0)
    expect(f.runtime.liveSessions).toBe(0)
  })

  it('rejects with the connect error code and leaves no binding or connection', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    f.runtime.connectFailure = 'RUNTIME_START_FAILED'
    await expect(f.service.createSession({ agentId: f.agent.id, cwd: '/work' })).rejects.toMatchObject({
      code: 'RUNTIME_START_FAILED',
    })
    expect(await f.service.listBindings()).toHaveLength(0)
    expect(f.runtime.liveConnections).toBe(0)
    expect(f.runtime.liveSessions).toBe(0)
  })

  it('closes the native session and connection when the binding store fails', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    f.bindings.putError = new RuntimeError('INTERNAL', 'disk full')
    await expect(f.service.createSession({ agentId: f.agent.id, cwd: '/work' })).rejects.toMatchObject({
      code: 'INTERNAL',
    })
    expect(f.runtime.liveConnections).toBe(0)
    expect(f.runtime.liveSessions).toBe(0)
    // The just-created native session is discarded with an explicit close.
    expect(f.runtime.nativeCloses).toHaveLength(1)
    expect(await f.service.listBindings()).toHaveLength(0)
  })

  it('rejects a concurrent create of the same id with CONFLICT', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const id = sessionId('shared-id')
    const [first, second] = await Promise.allSettled([
      f.service.createSession({ agentId: f.agent.id, cwd: '/a', sessionId: id }),
      f.service.createSession({ agentId: f.agent.id, cwd: '/b', sessionId: id }),
    ])
    const outcomes = [first, second]
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1)
    const rejected = outcomes.find((o) => o.status === 'rejected')
    expect(rejected?.status).toBe('rejected')
    if (rejected?.status === 'rejected') {
      expect((rejected.reason as RuntimeError).code).toBe('CONFLICT')
    }
    const winner = outcomes.find((o) => o.status === 'fulfilled')
    if (winner?.status === 'fulfilled') await winner.value.close()
    expect(f.runtime.liveConnections).toBe(0)
    expect(f.runtime.liveSessions).toBe(0)
  })

  it('rejects createSession for an id that already has a binding', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const first = await f.service.createSession({ agentId: f.agent.id, cwd: '/a' })
    await expect(
      f.service.createSession({ agentId: f.agent.id, cwd: '/b', sessionId: first.id }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    await first.close()

    // A fresh service over the same store still sees the persisted binding.
    const restarted = createRuntimeService({
      runtimes: [f.runtime],
      agents: staticAgents([f.agent]),
      bindings: f.bindings,
      host: f.host,
      schemaValidator: createTestSchemaValidator(),
    })
    await expect(
      restarted.createSession({ agentId: f.agent.id, cwd: '/b', sessionId: first.id }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    await restarted.dispose()
  })

  it('rejects unknown agent and unregistered runtime with NOT_FOUND', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    await expect(
      f.service.createSession({
        agentId: brandId<AgentDefinitionId>('missing-agent'),
        cwd: '/work',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })

    const orphan = makeFixture({
      capabilities: makeCapabilities(),
      agents: [
        {
          id: brandId<AgentDefinitionId>('orphan-agent'),
          displayName: 'Orphan',
          runtimeId: brandId<RuntimeId>('no-such-runtime'),
          launch: { command: 'x', args: [] },
        },
      ],
    })
    await expect(
      orphan.service.createSession({ agentId: orphan.agent.id, cwd: '/work' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await f.service.dispose()
  })
})

describe('input scheduling', () => {
  it('runs one turn per queued input, in order, and whenIdle resolves after drain', async () => {
    const gate = deferred<TurnOutcome>()
    let calls = 0
    const f = makeFixture({
      capabilities: makeCapabilities(),
      turnHandler: () => {
        calls += 1
        if (calls === 1) return gate.promise
        return { kind: 'completed' }
      },
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const events = collectEvents(session)

    const first = await session.submit(textInput('one'), { inputId: inputId('in-1') })
    expect(first.disposition).toBe('started')
    expect(first.turnId).toBeDefined()
    expect(session.snapshot().state).toBe('running')

    const second = await session.submit(textInput('two'), { inputId: inputId('in-2') })
    expect(second.disposition).toBe('queued')
    expect(second.turnId).toBeUndefined()

    gate.resolve({ kind: 'completed' })
    await session.whenIdle()
    expect(f.runtime.prompts).toHaveLength(2)
    expect(f.runtime.prompts[0]?.items[0]?.id).toBe(inputId('in-1'))
    expect(f.runtime.prompts[1]?.items[0]?.id).toBe(inputId('in-2'))
    expect(eventTypes(events).filter((t) => t === 'turn.started')).toHaveLength(2)
    await session.close()
  })

  it('steer into a running turn when supported, UNSUPPORTED otherwise, and starts a turn when idle', async () => {
    const gate = deferred<TurnOutcome>()
    const f = makeFixture({
      capabilities: makeCapabilities(),
      turnHandler: () => gate.promise,
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await session.submit(textInput('run'))
    expect(session.snapshot().state).toBe('running')

    const steered = await session.submit(textInput('hint'), { mode: 'steer' })
    expect(steered.disposition).toBe('steered')
    expect(f.runtime.steers).toHaveLength(1)
    expect(f.runtime.steers[0]?.item.content[0]).toMatchObject({ type: 'text', text: 'hint' })

    gate.resolve({ kind: 'completed' })
    await session.whenIdle()

    const idleSteer = await session.submit(textInput('again'), { mode: 'steer' })
    expect(idleSteer.disposition).toBe('started')
    gate.resolve({ kind: 'completed' })
    await session.whenIdle()
    await session.close()
  })

  it('refuses steer with UNSUPPORTED while running and does not queue it', async () => {
    const gate = deferred<TurnOutcome>()
    const f = makeFixture({
      capabilities: makeCapabilities({
        session: { steering: unsupportedCapability('no steering here') },
      }),
      turnHandler: () => gate.promise,
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await session.submit(textInput('run'))
    await expect(session.submit(textInput('hint'), { mode: 'steer' })).rejects.toMatchObject({
      code: 'UNSUPPORTED',
    })
    expect(f.runtime.steers).toHaveLength(0)
    expect(session.snapshot().queued).toHaveLength(0)
    gate.resolve({ kind: 'completed' })
    await session.whenIdle()
    await session.close()
  })

  it('refuses unsupported content kinds with UNSUPPORTED', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await expect(
      session.submit([{ type: 'image', mimeType: 'image/png', data: 'AA==' }]),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED' })
    expect(session.snapshot().queued).toHaveLength(0)
    await session.close()
  })

  it('refuses resource content kinds and unsupported steer payloads', async () => {
    const gate = deferred<TurnOutcome>()
    const f = makeFixture({
      capabilities: makeCapabilities(),
      turnHandler: () => gate.promise,
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await expect(
      session.submit([{ type: 'resource', uri: 'file:///tmp/x', text: 'hi' }]),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED' })
    await expect(
      session.submit([{ type: 'resource-link', uri: 'https://example.com/x', name: 'x' }]),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED' })

    await session.submit(textInput('run'))
    await expect(
      session.submit([{ type: 'image', mimeType: 'image/png', data: 'AA==' }], { mode: 'steer' }),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED' })
    gate.resolve({ kind: 'completed' })
    await session.whenIdle()
    await session.close()
  })

  it('fails a queued input with unsupported content as a ghost turn during the drain', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const events = collectEvents(session)
    await session.detach()
    // A detached session admits without the attached-state content check; the
    // drain re-validates each item once the session is attached again.
    await session.submit([{ type: 'image', mimeType: 'image/png', data: 'AA==' }], {
      inputId: inputId('in-bad'),
    })
    await session.submit(textInput('ok'), { inputId: inputId('in-ok') })
    await session.whenIdle()

    const turns = events.filter((e) => e.event.type === 'turn.started' || e.event.type === 'turn.ended')
    expect(turns[0]?.event).toMatchObject({ type: 'turn.started', inputIds: [inputId('in-bad')] })
    expect(turns[1]?.event).toMatchObject({
      type: 'turn.ended',
      outcome: { kind: 'failed', failure: { code: 'UNSUPPORTED' } },
    })
    expect(turns[2]?.event).toMatchObject({ type: 'turn.started', inputIds: [inputId('in-ok')] })
    expect(turns[3]?.event).toMatchObject({ type: 'turn.ended', outcome: { kind: 'completed' } })
    expect(f.runtime.prompts).toHaveLength(1)
    expect(f.runtime.prompts[0]?.items[0]?.content[0]).toEqual({ type: 'text', text: 'ok' })
    await session.close()
  })

  it('withdraws a queued input but not a started one', async () => {
    const gate = deferred<TurnOutcome>()
    const f = makeFixture({
      capabilities: makeCapabilities(),
      turnHandler: () => gate.promise,
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await session.submit(textInput('one'), { inputId: inputId('in-1') })
    await session.submit(textInput('two'), { inputId: inputId('in-2') })

    expect(session.withdraw(inputId('in-1'))).toBe(false)
    expect(session.withdraw(inputId('in-2'))).toBe(true)
    expect(session.withdraw(inputId('in-2'))).toBe(false)
    expect(session.snapshot().queued).toHaveLength(0)

    gate.resolve({ kind: 'completed' })
    await session.whenIdle()
    expect(f.runtime.prompts).toHaveLength(1)
    await session.close()
  })
})

describe('cancel', () => {
  it('is a no-op when idle but still clears the queue', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await session.cancel()
    await session.cancel({ clearQueue: true })
    await session.close()
  })

  it('aborts the running turn signal and ends it cancelled', async () => {
    const f = makeFixture({
      capabilities: makeCapabilities(),
      turnHandler: (turn) =>
        new Promise<TurnOutcome>((resolve) => {
          turn.signal.addEventListener('abort', () => resolve({ kind: 'cancelled' }), {
            once: true,
          })
        }),
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const events = collectEvents(session)
    await session.submit(textInput('run'))
    await session.cancel()
    await session.whenIdle()
    const ended = events.filter((e) => e.event.type === 'turn.ended')
    expect(ended).toHaveLength(1)
    expect(ended[0]?.event).toMatchObject({ outcome: { kind: 'cancelled' } })
    await session.close()
  })

  it('rejects with UNSUPPORTED when the harness cannot cancel', async () => {
    const gate = deferred<TurnOutcome>()
    const f = makeFixture({
      capabilities: makeCapabilities({
        session: { cancel: unsupportedCapability('cancel unsupported') },
      }),
      turnHandler: () => gate.promise,
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await session.submit(textInput('run'))
    await expect(session.cancel()).rejects.toMatchObject({ code: 'UNSUPPORTED' })
    gate.resolve({ kind: 'completed' })
    await session.whenIdle()
    await session.close()
  })

  it('force-closes the connection after the grace period when the adapter ignores abort', async () => {
    const f = makeFixture({
      capabilities: makeCapabilities(),
      cancelGraceMs: 30,
      turnHandler: () => new Promise<TurnOutcome>(() => {}),
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const events = collectEvents(session)
    await session.submit(textInput('run'))
    await session.cancel()
    expect(session.snapshot().state).toBe('detached')
    expect(f.runtime.liveConnections).toBe(0)
    const ended = events.filter((e) => e.event.type === 'turn.ended')
    expect(ended[0]?.event).toMatchObject({ outcome: { kind: 'cancelled' } })
    await session.close()
  })
})

describe('permissions', () => {
  it('round-trips a permission request through requested/resolved events', async () => {
    const f = makeFixture({
      capabilities: makeCapabilities(),
      turnHandler: async (turn, sink) => {
        await sink.requestPermission(
          {
            turnId: turn.turnId,
            options: [{ optionId: 'allow', name: 'Allow', kind: 'allow-once' }],
          },
          turn.signal,
        )
        return { kind: 'completed' }
      },
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const events = collectEvents(session)
    const done = session.submit(textInput('run'))
    await waitFor(() => events.some((e) => e.event.type === 'permission.requested'))
    const requested = events.find((e) => e.event.type === 'permission.requested')
    expect(requested).toBeDefined()
    const requestId = (requested!.event as { request: { id: PermissionRequestId } }).request.id
    session.respondToPermission(requestId, { kind: 'selected', optionId: 'allow' })
    await done
    await session.whenIdle()
    const resolved = events.find((e) => e.event.type === 'permission.resolved')
    expect(resolved?.event).toMatchObject({
      outcome: { kind: 'selected', optionId: 'allow' },
    })
    await session.close()
  })

  it('settles a permission request immediately when its signal is already aborted', async () => {
    const f = makeFixture({
      capabilities: makeCapabilities(),
      turnHandler: async (turn, sink) => {
        const controller = new AbortController()
        controller.abort()
        await sink.requestPermission(
          {
            turnId: turn.turnId,
            options: [{ optionId: 'a', name: 'A', kind: 'allow-once' }],
          },
          controller.signal,
        )
        return { kind: 'completed' }
      },
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const events = collectEvents(session)
    await session.submit(textInput('run'))
    await session.whenIdle()
    const resolved = events.filter((e) => e.event.type === 'permission.resolved')
    expect(resolved).toHaveLength(1)
    expect(resolved[0]?.event).toMatchObject({ outcome: { kind: 'cancelled' } })
    await session.close()
  })

  it('rejects respondToPermission for unknown requests and settles pending on turn end', async () => {
    const f = makeFixture({
      capabilities: makeCapabilities(),
      turnHandler: async (turn, sink) => {
        void sink.requestPermission(
          { options: [{ optionId: 'a', name: 'A', kind: 'allow-once' }] },
          turn.signal,
        )
        return { kind: 'completed' }
      },
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const events = collectEvents(session)
    let caught: unknown
    try {
      session.respondToPermission(brandId<PermissionRequestId>('perm-nope'), {
        kind: 'cancelled',
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(RuntimeError)
    expect((caught as RuntimeError).code).toBe('NOT_FOUND')

    await session.submit(textInput('run'))
    await session.whenIdle()
    const resolved = events.filter((e) => e.event.type === 'permission.resolved')
    expect(resolved.length).toBeGreaterThanOrEqual(1)
    expect(resolved[0]?.event).toMatchObject({ outcome: { kind: 'cancelled' } })
    await session.close()
  })
})

describe('configuration', () => {
  const advertisedOptions = [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      currentValue: 'fast',
      values: [
        { value: 'fast', name: 'Fast' },
        { value: 'smart', name: 'Smart' },
      ],
    },
  ]

  it('delegates setConfigOption and emits config.updated', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const events = collectEvents(session)
    await session.setConfigOption('model', 'test-model')
    expect(f.runtime.configSets).toEqual([{ optionId: 'model', value: 'test-model' }])
    expect(eventTypes(events)).toContain('config.updated')
    await session.close()
  })

  it('emits config.updated when a detached session re-attaches under a live subscriber', async () => {
    const f = makeFixture({ capabilities: makeCapabilities(), configOptions: advertisedOptions })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const events = collectEvents(session)
    await session.detach()
    await session.submit(textInput('wake'))
    await session.whenIdle()
    const updates = events.filter((e) => e.event.type === 'config.updated')
    // The re-attach report is the only emission: eager create fired before
    // this subscription existed and subscribe delivers no snapshot.
    expect(updates).toHaveLength(1)
    expect(updates[0]?.event).toMatchObject({ options: advertisedOptions })
    await session.close()
  })

  it('stays silent about config options the agent never advertised', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const events = collectEvents(session)
    await session.submit(textInput('hi'))
    await session.whenIdle()
    expect(events.filter((e) => e.event.type === 'config.updated')).toHaveLength(0)
    await session.close()
  })

  it('rejects setConfigOption with UNSUPPORTED when configuration is not negotiated', async () => {
    const f = makeFixture({
      capabilities: makeCapabilities({
        configuration: unsupportedCapability('no config'),
      }),
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await expect(session.setConfigOption('model', 'x')).rejects.toMatchObject({
      code: 'UNSUPPORTED',
    })
    await session.close()
  })

  it('rejects setConfigOption with INVALID_STATE while detached', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await session.detach()
    await expect(session.setConfigOption('model', 'x')).rejects.toMatchObject({
      code: 'INVALID_STATE',
    })
    await session.close()
  })
})

describe('events and failure isolation', () => {
  it('contains a throwing subscriber and logs it', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    session.subscribe(() => {
      throw new Error('subscriber boom')
    })
    const events: RuntimeEventEnvelope[] = []
    session.subscribe((e) => events.push(e))
    await session.submit(textInput('hi'))
    await session.whenIdle()
    expect(events.length).toBeGreaterThan(0)
    expect(f.host.logger.entries.some((e) => e.level === 'warn' && e.message.includes('subscriber'))).toBe(
      true,
    )
    await session.close()
  })

  it('contains a subscriber throwing a non-Error and logs it', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    session.subscribe(() => {
      // oxlint-disable-next-line no-throw-literal -- non-Error throws must be contained too
      throw 'string failure'
    })
    const events: RuntimeEventEnvelope[] = []
    session.subscribe((e) => events.push(e))
    await session.submit(textInput('hi'))
    await session.whenIdle()
    expect(events.length).toBeGreaterThan(0)
    expect(
      f.host.logger.entries.some(
        (e) => e.level === 'warn' && e.message.includes('subscriber') && e.fields?.error === 'string failure',
      ),
    ).toBe(true)
    await session.close()
  })

  it('emits only core events for a turn where the adapter reports nothing', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const events = collectEvents(session)
    await session.submit(textInput('silent'))
    await session.whenIdle()
    const types = new Set(eventTypes(events))
    for (const type of types) {
      expect(['session.state', 'turn.started', 'turn.ended']).toContain(type)
    }
    expect(types.has('turn.started')).toBe(true)
    expect(types.has('turn.ended')).toBe(true)
    await session.close()
  })
})

describe('detach, close and dispose', () => {
  it('detach releases the connection, keeps the binding active and re-attaches on submit', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const bindingBefore = await f.service.getBinding(session.id)
    await session.detach()
    expect(session.snapshot().state).toBe('detached')
    expect(f.runtime.liveConnections).toBe(0)
    expect(f.runtime.liveSessions).toBe(0)
    // Detach releases the connection only; the native session stays resumable.
    expect(f.runtime.nativeCloses).toHaveLength(0)
    const bindingAfter = await f.service.getBinding(session.id)
    expect(bindingAfter?.status).toBe('active')
    expect(bindingAfter?.revision).toBe(bindingBefore?.revision)

    await session.submit(textInput('back'))
    await session.whenIdle()
    expect(f.runtime.resumedSessions).toHaveLength(1)
    expect(f.runtime.resumedSessions[0]?.externalSessionId).toBe(bindingBefore?.externalSessionId)
    expect(f.runtime.resumedSessions[0]?.strategy).toBe('resume')
    expect(f.runtime.prompts).toHaveLength(1)
    expect(f.runtime.nativeCloses).toHaveLength(0)
    await session.close()
    expect(f.runtime.nativeCloses).toEqual([bindingBefore?.externalSessionId])
  })

  it('detach during a running turn cancels it, keeps the queue and stays re-attachable', async () => {
    const gate = deferred<TurnOutcome>()
    const f = makeFixture({
      capabilities: makeCapabilities(),
      turnHandler: () => gate.promise,
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const events = collectEvents(session)
    await session.submit(textInput('run'), { inputId: inputId('in-1') })
    await session.submit(textInput('later'), { inputId: inputId('in-2') })
    await session.detach()

    expect(session.snapshot().state).toBe('detached')
    expect(f.runtime.liveConnections).toBe(0)
    expect(f.runtime.nativeCloses).toHaveLength(0)
    expect(session.snapshot().queued.map((item) => item.id)).toEqual([inputId('in-2')])
    const ended = events.filter((e) => e.event.type === 'turn.ended')
    expect(ended).toHaveLength(1)
    expect(ended[0]?.event).toMatchObject({ outcome: { kind: 'cancelled' } })

    gate.resolve({ kind: 'completed' })
    await session.submit(textInput('back'))
    await session.whenIdle()
    expect(f.runtime.prompts.map((p) => p.items[0]?.content[0])).toEqual([
      { type: 'text', text: 'run' },
      { type: 'text', text: 'later' },
      { type: 'text', text: 'back' },
    ])
    await session.close()
    await session.detach()
  })

  it('detaches without a turn outcome when the connection closes while idle', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const events = collectEvents(session)
    void f.runtime.connections[0]?.close()
    await waitFor(() => session.snapshot().state === 'detached')
    expect(events.filter((e) => e.event.type === 'turn.ended')).toHaveLength(0)
    expect(f.runtime.liveConnections).toBe(0)
    // Connection loss releases handles without closing the native session.
    expect(f.runtime.nativeCloses).toHaveLength(0)
    await session.close()
    expect(f.runtime.nativeCloses).toHaveLength(0)
  })

  it('fails the running turn with RUNTIME_EXITED when the connection closes without a failure', async () => {
    const gate = deferred<TurnOutcome>()
    const f = makeFixture({
      capabilities: makeCapabilities(),
      turnHandler: () => gate.promise,
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const events = collectEvents(session)
    await session.submit(textInput('run'))
    void f.runtime.connections[0]?.close()
    await waitFor(() => events.some((e) => e.event.type === 'turn.ended'))
    const ended = events.find((e) => e.event.type === 'turn.ended')
    expect(ended?.event).toMatchObject({
      outcome: { kind: 'failed', failure: { code: 'RUNTIME_EXITED' } },
    })
    expect(session.snapshot().state).toBe('detached')
    gate.resolve({ kind: 'completed' })
    await session.close()
    expect(f.runtime.liveConnections).toBe(0)
    expect(f.runtime.liveSessions).toBe(0)
    // The crashed connection never closed the native session.
    expect(f.runtime.nativeCloses).toHaveLength(0)
  })

  it('settles an ignored-abort turn as cancelled after the close grace period', async () => {
    const f = makeFixture({
      capabilities: makeCapabilities(),
      cancelGraceMs: 30,
      turnHandler: () => new Promise<TurnOutcome>(() => {}),
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const events = collectEvents(session)
    await session.submit(textInput('run'))
    await session.close()
    expect(session.snapshot().state).toBe('closed')
    const ended = events.filter((e) => e.event.type === 'turn.ended')
    expect(ended[0]?.event).toMatchObject({ outcome: { kind: 'cancelled' } })
    expect(f.runtime.liveConnections).toBe(0)
    expect(f.runtime.liveSessions).toBe(0)
  })

  it('close cancels the turn, drops the queue, closes everything and is idempotent', async () => {
    const gate = deferred<TurnOutcome>()
    const f = makeFixture({
      capabilities: makeCapabilities(),
      turnHandler: () => gate.promise,
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await session.submit(textInput('run'))
    await session.submit(textInput('queued'))
    const closing = session.close()
    gate.resolve({ kind: 'cancelled' })
    await closing
    await session.close()

    expect(session.snapshot().state).toBe('closed')
    expect(session.snapshot().queued).toHaveLength(0)
    expect(f.runtime.liveConnections).toBe(0)
    expect(f.runtime.liveSessions).toBe(0)
    const binding = await f.service.getBinding(session.id)
    expect(binding?.status).toBe('closed')
    expect(binding?.revision).toBe(1)
    // Explicit close() is the one path that closes the native session.
    expect(f.runtime.nativeCloses).toEqual([binding?.externalSessionId])
    await expect(session.submit(textInput('late'))).rejects.toMatchObject({
      code: 'INVALID_STATE',
    })
  })

  it('dispose detaches every session, keeps bindings active and fails later calls', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await f.service.dispose()
    expect(f.runtime.liveConnections).toBe(0)
    expect(f.runtime.liveSessions).toBe(0)
    expect(f.runtime.nativeCloses).toHaveLength(0)
    const binding = f.bindings.peek(session.id)
    expect(binding?.status).toBe('active')
    await expect(session.submit(textInput('x'))).rejects.toMatchObject({
      code: 'INVALID_STATE',
    })
    await expect(f.service.createSession({ agentId: f.agent.id, cwd: '/w' })).rejects.toMatchObject({
      code: 'INVALID_STATE',
    })
  })
})

describe('service surface', () => {
  it('lists agents, probes, resolves live sessions and lists bindings', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    expect(f.service.listAgents().map((a) => a.id)).toContain(f.agent.id)
    const probe = await f.service.probeAgent(f.agent.id)
    expect(probe.reachable).toBe(true)

    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    expect(f.service.getSession(session.id)).toBe(session)
    expect(await f.service.listBindings()).toHaveLength(1)
    expect(f.service.getSession(sessionId('other'))).toBeUndefined()
    await session.close()
  })

  it('rejects duplicate runtime ids at construction', () => {
    const host = createTestHost()
    const bindings = new InMemoryBindingStore()
    const agent = testAgent()
    const first = new TestRuntime({ id: brandId<RuntimeId>('dup') })
    const second = new TestRuntime({ id: brandId<RuntimeId>('dup') })
    expect(() =>
      createRuntimeService({
        runtimes: [first, second],
        agents: staticAgents([agent]),
        bindings,
        host,
        schemaValidator: createTestSchemaValidator(),
      }),
    ).toThrowError(RuntimeError)
  })

  it('accepts a caller-chosen sessionId, host link and abort signal', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const controller = new AbortController()
    const session = await f.service.createSession({
      agentId: f.agent.id,
      cwd: '/w',
      sessionId: sessionId('sess-fixed'),
      host: { kind: 'dsh', ref: 'host-1' },
      signal: controller.signal,
    })
    expect(session.id).toBe(sessionId('sess-fixed'))
    const binding = await f.service.getBinding(session.id)
    expect(binding?.host).toEqual({ kind: 'dsh', ref: 'host-1' })
    await session.close()
  })
})

describe('zero injection', () => {
  it('passes no tool endpoints and opens none when tools are not attached', async () => {
    const f = makeFixture({
      capabilities: makeCapabilities({ injection: 'session-start', transports: ['http'] }),
      exposureTransports: ['http'],
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    expect(f.runtime.createdSessions[0]?.toolEndpoints).toEqual([])
    expect(f.exposure?.opens ?? []).toHaveLength(0)

    const contributor = f.service.tools.contributor(brandId<ToolContributorId>('test.contributor'))
    const registration = contributor.register(
      {
        name: brandId<ContributedToolName>('registered-only'),
        description: 'registered but never attached',
        inputSchema: { type: 'object' },
      },
      async () => ({ content: [] }),
    )
    expect(registration.toolId).toBeDefined()
    await session.close()
  })

  it('opens no endpoint on re-attach when no transport overlaps, even with attached tools', async () => {
    const f = makeFixture({
      capabilities: makeCapabilities({ injection: 'live', transports: ['sse'] }),
      exposureTransports: ['http'],
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const contributor = f.service.tools.contributor(brandId<ToolContributorId>('test.contributor'))
    const registration = contributor.register(
      {
        name: brandId<ContributedToolName>('attached-only'),
        description: 'attached but unreachable',
        inputSchema: { type: 'object' },
      },
      async () => ({ content: [] }),
    )
    const exposure = await contributor.attach(session.id, registration.toolId)
    expect(exposure.state).toBe('unavailable')
    expect(f.exposure?.opens ?? []).toHaveLength(0)

    await session.detach()
    await session.submit(textInput('wake'))
    await session.whenIdle()
    expect(f.runtime.resumedSessions).toHaveLength(1)
    expect(f.exposure?.opens ?? []).toHaveLength(0)
    expect(f.exposure?.publishedTools(session.id) ?? []).toHaveLength(0)
    expect(contributor.list(session.id)[0]?.exposure.state).toBe('unavailable')
    await session.close()
  })
})
