/**
 * Contract tests for re-attach semantics: connection crashes, cold and lazy
 * resume, resume strategies, failure classification and binding transitions.
 */

import { describe, expect, it } from 'vitest'
import { RuntimeError, brandId } from '@dsh-ear/contracts'
import type { AgentDefinitionId, ExternalSessionId, RuntimeSessionId, TurnOutcome } from '@dsh-ear/contracts'
import { createRuntimeService } from '@dsh-ear/core'
import { TestRuntime, createTestHost, createTestSchemaValidator, staticAgents } from '@dsh-ear/testing'
import { collectEvents, makeCapabilities, makeFixture, textInput, waitFor } from '../support/fixture.ts'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('connection crash and re-attach', () => {
  it('fails the running turn, cancels permissions, detaches and resumes on next submit', async () => {
    const gate = deferred<TurnOutcome>()
    let firstTurn = true
    const f = makeFixture({
      capabilities: makeCapabilities(),
      turnHandler: (turn, sink) => {
        if (!firstTurn) return { kind: 'completed' as const }
        firstTurn = false
        void sink.requestPermission(
          { options: [{ optionId: 'a', name: 'A', kind: 'allow-once' }] },
          turn.signal,
        )
        return gate.promise
      },
    })
    const session = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const bindingBefore = await f.service.getBinding(session.id)
    const events = collectEvents(session)

    await session.submit(textInput('run'))
    await session.submit(textInput('later'))
    await waitFor(() => events.some((e) => e.event.type === 'permission.requested'))

    f.runtime.crashConnections()
    await waitFor(() => session.snapshot().state === 'detached')

    const ended = events.filter((e) => e.event.type === 'turn.ended')
    expect(ended).toHaveLength(1)
    expect(ended[0]?.event).toMatchObject({
      outcome: { kind: 'failed', failure: { code: 'RUNTIME_EXITED' } },
    })
    const resolved = events.filter((e) => e.event.type === 'permission.resolved')
    expect(resolved[0]?.event).toMatchObject({ outcome: { kind: 'cancelled' } })
    expect(session.snapshot().state).toBe('detached')
    expect(session.snapshot().queued.map((i) => i.id)).toHaveLength(1)
    const bindingAfter = await f.service.getBinding(session.id)
    expect(bindingAfter?.status).toBe('active')
    expect(bindingAfter?.revision).toBe(bindingBefore?.revision)
    // A crashed connection releases handles without closing the native session.
    expect(f.runtime.nativeCloses).toHaveLength(0)

    // Next submit re-attaches through resume and drains the kept queue.
    await session.submit(textInput('trigger'))
    await session.whenIdle()
    expect(f.runtime.resumedSessions).toHaveLength(1)
    expect(f.runtime.resumedSessions[0]?.externalSessionId).toBe(bindingBefore?.externalSessionId)
    expect(f.runtime.resumedSessions[0]?.strategy).toBe('resume')
    // prompts[0] is the crashed 'run' turn; the re-attach drains the kept
    // queue ('later') and then the triggering input.
    expect(f.runtime.prompts.map((p) => p.items[0]?.content[0])).toEqual([
      { type: 'text', text: 'run' },
      { type: 'text', text: 'later' },
      { type: 'text', text: 'trigger' },
    ])
    await session.close()
    expect(f.runtime.liveConnections).toBe(0)
    expect(f.runtime.liveSessions).toBe(0)
    // Only the resumed native session was explicitly closed — never the crashed one.
    expect(f.runtime.nativeCloses).toEqual([bindingBefore?.externalSessionId])
  })
})

describe('resumeSession', () => {
  it('eagerly re-attaches a cold binding without replaying prompts', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const first = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const externalSessionId = (await f.service.getBinding(first.id))?.externalSessionId
    await first.detach()
    await f.service.dispose()
    // Detach + dispose release connections only; no native session is closed.
    expect(f.runtime.nativeCloses).toHaveLength(0)

    // Fresh service over the same store and a fresh adapter.
    const host = createTestHost()
    const bindings = f.bindings
    const runtime = new TestRuntime({
      id: f.runtime.id,
      capabilities: makeCapabilities(),
    })
    const service = createRuntimeService({
      runtimes: [runtime],
      agents: staticAgents([f.agent]),
      bindings,
      host,
      schemaValidator: createTestSchemaValidator(),
    })

    const resumed = await service.resumeSession(first.id)
    expect(resumed.snapshot().state).toBe('idle')
    expect(runtime.resumedSessions).toHaveLength(1)
    expect(runtime.resumedSessions[0]?.externalSessionId).toBe(externalSessionId)
    expect(runtime.prompts).toHaveLength(0)
    await resumed.close()
    expect(runtime.liveConnections).toBe(0)
    expect(runtime.liveSessions).toBe(0)
  })

  it('delivers load-strategy replay events marked replay: true', async () => {
    const f = makeFixture({
      capabilities: makeCapabilities(),
      resumeStrategy: 'load',
    })
    const first = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await first.detach()
    await f.service.dispose()

    const host = createTestHost()
    const runtime = new TestRuntime({
      id: f.runtime.id,
      capabilities: makeCapabilities(),
      resumeStrategy: 'load',
    })
    runtime.onResume = (_request, sink) => {
      sink.emit(
        {
          type: 'message.delta',
          role: 'assistant',
          content: { type: 'text', text: 'old' },
        },
        { replay: true },
      )
    }
    const service = createRuntimeService({
      runtimes: [runtime],
      agents: staticAgents([f.agent]),
      bindings: f.bindings,
      host,
      schemaValidator: createTestSchemaValidator(),
    })

    // Lazy resume returns a detached handle; subscribing before the first
    // submit captures the replayed history emitted during re-attach.
    const lazy = await service.resumeSession(first.id, { attach: 'lazy' })
    const events = collectEvents(lazy)
    await lazy.submit(textInput('go'))
    await lazy.whenIdle()
    const replayed = events.filter((e) => e.replay === true)
    expect(replayed.length).toBeGreaterThan(0)
    expect(replayed[0]?.event.type).toBe('message.delta')
    const live = events.filter((e) => e.replay !== true)
    expect(live.some((e) => e.event.type === 'turn.started')).toBe(true)
    await lazy.close()
    expect(runtime.liveConnections).toBe(0)
    expect(runtime.liveSessions).toBe(0)
  })

  it('shares one cold session across concurrent lazy and eager resumes', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const first = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await f.service.dispose()
    const service = createRuntimeService({
      runtimes: [f.runtime],
      agents: staticAgents([f.agent]),
      bindings: f.bindings,
      host: f.host,
      schemaValidator: createTestSchemaValidator(),
    })
    const [lazy, eager] = await Promise.all([
      service.resumeSession(first.id, { attach: 'lazy' }),
      service.resumeSession(first.id),
    ])
    expect(eager).toBe(lazy)
    expect(eager.snapshot().state).toBe('idle')
    expect(f.runtime.resumedSessions).toHaveLength(1)
    await eager.close()
  })

  it('does not start a connection after disposal during a binding lookup', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const creating = f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await f.service.dispose()
    await expect(creating).rejects.toMatchObject({ code: 'INVALID_STATE' })
    expect(f.runtime.connections).toHaveLength(0)
  })

  it('returns a detached handle for lazy resume and attaches on first submit', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const first = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await first.detach()
    await f.service.dispose()

    const host = createTestHost()
    const runtime = new TestRuntime({ id: f.runtime.id, capabilities: makeCapabilities() })
    const service = createRuntimeService({
      runtimes: [runtime],
      agents: staticAgents([f.agent]),
      bindings: f.bindings,
      host,
      schemaValidator: createTestSchemaValidator(),
    })
    const connectionsBefore = runtime.connections.length
    const lazy = await service.resumeSession(first.id, { attach: 'lazy' })
    expect(lazy.snapshot().state).toBe('detached')
    expect(runtime.connections).toHaveLength(connectionsBefore)

    await lazy.submit(textInput('wake'))
    await lazy.whenIdle()
    expect(lazy.snapshot().state).toBe('idle')
    expect(runtime.connections.length).toBeGreaterThan(connectionsBefore)
    expect(runtime.prompts).toHaveLength(1)
    await lazy.close()
  })

  it('lazy resume followed by close opens no connection and closes the binding', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const first = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await first.detach()
    await f.service.dispose()
    expect(f.runtime.nativeCloses).toHaveLength(0)

    const host = createTestHost()
    const runtime = new TestRuntime({ id: f.runtime.id, capabilities: makeCapabilities() })
    const service = createRuntimeService({
      runtimes: [runtime],
      agents: staticAgents([f.agent]),
      bindings: f.bindings,
      host,
      schemaValidator: createTestSchemaValidator(),
    })

    const lazy = await service.resumeSession(first.id, { attach: 'lazy' })
    expect(lazy.snapshot().state).toBe('detached')
    // Nothing reached the harness: no connection, no native resume, no prompt.
    expect(runtime.connections).toHaveLength(0)
    expect(runtime.resumedSessions).toHaveLength(0)
    expect(runtime.prompts).toHaveLength(0)

    await lazy.close()
    expect(lazy.snapshot().state).toBe('closed')
    expect(runtime.connections).toHaveLength(0)
    expect(runtime.liveConnections).toBe(0)
    expect(runtime.liveSessions).toBe(0)
    expect(runtime.nativeCloses).toHaveLength(0)
    expect(runtime.prompts).toHaveLength(0)
    const binding = await service.getBinding(first.id)
    expect(binding?.status).toBe('closed')
  })

  it('fails closed with RESUME_UNAVAILABLE for resumeStrategy none, permanently', async () => {
    const f = makeFixture({
      capabilities: makeCapabilities(),
      resumeStrategy: 'none',
    })
    const first = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await first.detach()
    await f.service.dispose()

    const host = createTestHost()
    const runtime = new TestRuntime({
      id: f.runtime.id,
      capabilities: makeCapabilities(),
      resumeStrategy: 'none',
    })
    const service = createRuntimeService({
      runtimes: [runtime],
      agents: staticAgents([f.agent]),
      bindings: f.bindings,
      host,
      schemaValidator: createTestSchemaValidator(),
    })
    await expect(service.resumeSession(first.id)).rejects.toMatchObject({
      code: 'RESUME_UNAVAILABLE',
    })
    const binding = f.bindings.peek(first.id)
    expect(binding?.status).toBe('unrecoverable')
    await expect(service.resumeSession(first.id)).rejects.toMatchObject({
      code: 'RESUME_UNAVAILABLE',
    })
    expect(runtime.connections).toHaveLength(0)
  })

  it('marks the binding unrecoverable when the adapter reports RESUME_UNAVAILABLE', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const first = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await first.detach()
    await f.service.dispose()

    const host = createTestHost()
    const runtime = new TestRuntime({ id: f.runtime.id, capabilities: makeCapabilities() })
    runtime.resumeFailure = 'RESUME_UNAVAILABLE'
    const service = createRuntimeService({
      runtimes: [runtime],
      agents: staticAgents([f.agent]),
      bindings: f.bindings,
      host,
      schemaValidator: createTestSchemaValidator(),
    })
    await expect(service.resumeSession(first.id)).rejects.toMatchObject({
      code: 'RESUME_UNAVAILABLE',
    })
    expect(f.bindings.peek(first.id)?.status).toBe('unrecoverable')
  })

  it('treats a gone native session (NOT_FOUND) as unrecoverable', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const first = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const externalSessionId = (await f.service.getBinding(first.id))?.externalSessionId
    await first.detach()
    await f.service.dispose()

    const host = createTestHost()
    const runtime = new TestRuntime({ id: f.runtime.id, capabilities: makeCapabilities() })
    if (externalSessionId !== undefined) runtime.markSessionGone(externalSessionId)
    const service = createRuntimeService({
      runtimes: [runtime],
      agents: staticAgents([f.agent]),
      bindings: f.bindings,
      host,
      schemaValidator: createTestSchemaValidator(),
    })
    await expect(service.resumeSession(first.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(f.bindings.peek(first.id)?.status).toBe('unrecoverable')
  })

  it('keeps the session detached on AUTH_REQUIRED and fails only the triggering turn', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const first = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const externalSessionId = (await f.service.getBinding(first.id))?.externalSessionId
    await first.detach()
    await f.service.dispose()

    const host = createTestHost()
    const runtime = new TestRuntime({ id: f.runtime.id, capabilities: makeCapabilities() })
    runtime.onResume = () => {
      throw new RuntimeError('AUTH_REQUIRED', 'login required')
    }
    const service = createRuntimeService({
      runtimes: [runtime],
      agents: staticAgents([f.agent]),
      bindings: f.bindings,
      host,
      schemaValidator: createTestSchemaValidator(),
    })

    // Lazy resume gives us a handle to submit through.
    const lazy = await service.resumeSession(first.id, { attach: 'lazy' })
    const events = collectEvents(lazy)
    await lazy.submit(textInput('try'))
    await waitFor(() =>
      events.some(
        (e) =>
          e.event.type === 'turn.ended' &&
          (e.event as { outcome?: { kind?: string; failure?: { code?: string } } }).outcome?.failure?.code ===
            'AUTH_REQUIRED',
      ),
    )
    expect(lazy.snapshot().state).toBe('detached')
    const binding = f.bindings.peek(first.id)
    expect(binding?.status).toBe('active')
    expect(binding?.revision).toBe(0)
    expect(externalSessionId).toBeDefined()

    // A later submit retries the attach; clear the failure first.
    runtime.onResume = undefined
    await lazy.submit(textInput('retry'))
    await lazy.whenIdle()
    expect(lazy.snapshot().state).toBe('idle')
    await lazy.close()
    expect(runtime.liveConnections).toBe(0)
    expect(runtime.liveSessions).toBe(0)
  })

  it('rejects closed and missing bindings and dedupes concurrent resumes', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    await expect(f.service.resumeSession(sessionId('never-existed'))).rejects.toMatchObject({
      code: 'NOT_FOUND',
    })

    const first = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await first.close()
    await expect(f.service.resumeSession(first.id)).rejects.toMatchObject({
      code: 'INVALID_STATE',
    })

    // Live session resume returns the same handle.
    const second = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    const again = await f.service.resumeSession(second.id)
    expect(again).toBe(second)
    await second.close()

    // Concurrent resumes of one detached binding share a single attach.
    const third = await f.service.createSession({ agentId: f.agent.id, cwd: '/w' })
    await third.detach()
    const [r1, r2] = await Promise.all([f.service.resumeSession(third.id), f.service.resumeSession(third.id)])
    expect(r1).toBe(r2)
    expect(f.runtime.resumedSessions).toHaveLength(1)
    await r1.close()
    expect(f.runtime.liveConnections).toBe(0)
    expect(f.runtime.liveSessions).toBe(0)
  })

  it('fails closed when the persisted binding has no externalSessionId', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const id = sessionId('sess-noext')
    f.bindings.seed({
      sessionId: id,
      runtimeId: f.runtime.id,
      agentDefinitionId: f.agent.id,
      cwd: '/w',
      resumeStrategy: 'resume',
      status: 'active',
      createdAt: 0,
      updatedAt: 0,
      revision: 0,
    })
    const lazy = await f.service.resumeSession(id, { attach: 'lazy' })
    const events = collectEvents(lazy)
    await lazy.submit(textInput('go'))
    const idle = lazy.whenIdle()
    await waitFor(() => lazy.snapshot().state === 'failed')
    expect(lazy.snapshot().queued).toEqual([])
    await idle

    expect(lazy.snapshot().failure?.code).toBe('RESUME_UNAVAILABLE')
    expect(f.bindings.peek(id)?.status).toBe('unrecoverable')
    // The attach failed before resumeSession ran, so no native session was
    // created and the head input was dropped without a ghost turn.
    expect(f.runtime.resumedSessions).toHaveLength(0)
    expect(events.filter((e) => e.event.type === 'turn.ended')).toHaveLength(0)
    expect(f.runtime.liveConnections).toBe(0)
    expect(f.runtime.liveSessions).toBe(0)
    await lazy.detach()
  })

  it('rejects resume when the agent definition no longer exists', async () => {
    const f = makeFixture({ capabilities: makeCapabilities() })
    const id = sessionId('sess-ghost-agent')
    f.bindings.seed({
      sessionId: id,
      runtimeId: f.runtime.id,
      agentDefinitionId: brandId<AgentDefinitionId>('ghost-agent'),
      externalSessionId: brandId<ExternalSessionId>('ext-ghost'),
      cwd: '/w',
      resumeStrategy: 'resume',
      status: 'active',
      createdAt: 0,
      updatedAt: 0,
      revision: 0,
    })
    await expect(f.service.resumeSession(id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(f.runtime.connections).toHaveLength(0)
    expect(f.runtime.liveConnections).toBe(0)
  })
})

function sessionId(value: string): RuntimeSessionId {
  return brandId<RuntimeSessionId>(value)
}
