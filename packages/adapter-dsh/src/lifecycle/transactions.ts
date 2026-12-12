/**
 * Plugin-owned creation/resume transactions (ADR-0004 decision 2), mirroring
 * the public steps of the native agent-loop transaction without the loop:
 *
 * create: `sessions.prepare` → `sessionPersistence.create` → initialize
 *   (`sessions.enter/announce` → `agents.enter/announce`)
 * resume: `sessionPersistence.open('write')` → `read` →
 *   `interruptedTurnClosers` append → `sessions.prepare(seed+meta)` → same
 *   initialize with `source: 'resume'`.
 *
 * Every step uses package-entry exports only. Rollback runs in reverse and
 * never leaves a half-published session or agent.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { AgentRegistry, SessionStartSource } from '@deepseek-ai/dsh-agent'
import { SessionId, interruptedTurnClosers, SessionPreparation } from '@deepseek-ai/dsh-session'
import type { Session, SessionStore } from '@deepseek-ai/dsh-session'
import type {
  SessionPersistence,
  SessionHandle as PersistenceHandle,
} from '@deepseek-ai/dsh-session-persistence'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type { InboxState } from '@deepseek-ai/dsh-agent'
import type { Scope } from '@deepseek-ai/dsh-scope'
import { randomUUID } from 'node:crypto'
import { RuntimeError } from '@dsh-ear/contracts'
import type {
  AgentDefinitionId,
  ExternalAgentRuntimeApi,
  RuntimeBinding,
  RuntimeSessionHandle,
  RuntimeSessionId,
} from '@dsh-ear/contracts'
import { ExternalAgent } from '../agent/external-agent.ts'
import { SessionRecordWriter } from '../persistence/plugin-records.ts'
import type { OpenedBindingStore } from '../persistence/binding-store.ts'

/** Host services the transactions need, resolved once by the owning service. */
export interface LifecycleDeps {
  readonly hostCtx: Context
  readonly sessions: SessionStore
  readonly agents: AgentRegistry
  readonly persistence: SessionPersistence | undefined
  readonly bindings: OpenedBindingStore
  readonly inboxHandle: ProjectionHandle<InboxState>
  readonly runtime: ExternalAgentRuntimeApi
}

/** A fully published external agent plus its ordered teardown. */
export interface LiveExternalAgent {
  readonly agent: ExternalAgent
  readonly session: Session
  readonly runtime: RuntimeSessionHandle
  readonly binding: RuntimeBinding
  /** Ordered teardown: agent → registries → persistence → scope. */
  dispose(): Promise<void>
}

/**
 * The `agentPreset` sentinel every external session records in its creation
 * header. It is deliberately NOT a registered preset id: when the plugin is
 * absent, the native session controller's resume path resolves the recorded
 * preset through `agentPresets.resolve` and fails closed with
 * `agent-preset/not-found` instead of restoring the session as a native
 * agent (second fail-closed layer behind the `agent/created` veto, ADR-0004).
 * The plugin never registers this id; nothing may select it for real.
 */
export const EXTERNAL_SESSION_AGENT_PRESET = 'dsh-ear/external'

/** Mint the shared DSH/runtime session identity for a new external session. */
export function mintExternalSessionId(): SessionId {
  return SessionId(`external-${randomUUID()}`)
}

/**
 * Create one external session end-to-end: runtime session first (no DSH side
 * effects), then the DSH publication transaction. Any failure after the
 * runtime create closes the runtime session (binding → `closed`).
 */
export async function createExternalSession(
  deps: LifecycleDeps,
  request: { agentId: AgentDefinitionId; cwd: string; sessionId?: SessionId },
): Promise<LiveExternalAgent> {
  const sessionId = request.sessionId ?? mintExternalSessionId()
  const runtime = await deps.runtime.createSession({
    agentId: request.agentId,
    cwd: request.cwd,
    sessionId: sessionId as unknown as RuntimeSessionId,
    host: { kind: 'dsh', ref: sessionId },
  })
  try {
    return await publishCreated(deps, {
      sessionId,
      cwd: request.cwd,
      runtime,
      agentId: request.agentId,
    })
  } catch (error: unknown) {
    await runtime.close().catch(() => {})
    throw error
  }
}

async function publishCreated(
  deps: LifecycleDeps,
  request: { sessionId: SessionId; cwd: string; runtime: RuntimeSessionHandle; agentId: AgentDefinitionId },
): Promise<LiveExternalAgent> {
  const session = deps.sessions.prepare(request.sessionId, {
    meta: { cwd: request.cwd, agentPreset: EXTERNAL_SESSION_AGENT_PRESET },
  })
  using _preparation = SessionPreparation.create(session)
  const handle = await createHandle(deps, session)
  try {
    return await initialize(deps, {
      session,
      handle,
      runtime: request.runtime,
      source: 'startup',
      agentDefinitionId: request.agentId,
      binding: await requireBinding(deps, request.sessionId),
    })
  } catch (error: unknown) {
    await handle?.close().catch(() => {})
    throw error
  }
}

async function requireBinding(deps: LifecycleDeps, sessionId: SessionId): Promise<RuntimeBinding> {
  const binding = await deps.bindings.store.get(sessionId as unknown as RuntimeSessionId)
  if (binding === undefined) {
    throw new RuntimeError('INTERNAL', `runtime session "${sessionId}" has no persisted binding`)
  }
  return binding
}

async function createHandle(deps: LifecycleDeps, session: Session): Promise<PersistenceHandle | undefined> {
  const persistence = deps.persistence
  if (persistence === undefined) return undefined
  return persistence.create(session.header, {
    inheritedEventCount: session.inheritedEventCount,
  })
}

/**
 * Re-attach one persisted external session: runtime resume (lazy) →
 * persistence write ownership → read + crash repair → prepare(seed) →
 * initialize with `source: 'resume'`. Failures detach the runtime handle and
 * leave the binding `active` so a later attempt can retry; the fail-closed
 * veto covers the unregistered window.
 */
export async function resumeExternalSession(
  deps: LifecycleDeps,
  sessionId: SessionId,
): Promise<LiveExternalAgent> {
  const binding = await deps.bindings.store.get(sessionId as unknown as RuntimeSessionId)
  if (binding === undefined) {
    throw new RuntimeError('NOT_FOUND', `no external session binding for "${sessionId}"`)
  }
  const runtime = await deps.runtime.resumeSession(sessionId as unknown as RuntimeSessionId, {
    attach: 'lazy',
  })
  const persistence = deps.persistence
  if (persistence === undefined) {
    await runtime.detach().catch(() => {})
    throw new Error(`cannot resume external session "${sessionId}": session persistence is not configured`)
  }
  let handle: PersistenceHandle | undefined
  try {
    handle = await persistence.open(sessionId, 'write')
    const coldRead = await handle.read(0)
    const persisted = coldRead.events
    const closers = interruptedTurnClosers(persisted)
    if (closers.length > 0) await handle.append(closers)
    const session = deps.sessions.prepare(sessionId, {
      seed: [...persisted, ...closers],
      meta: structuredClone(handle.header),
      inheritedEventCount: handle.inheritedEventCount,
      eventState: coldRead.eventState,
    })
    using _preparation = SessionPreparation.create(session)
    return await initialize(deps, {
      session,
      handle,
      runtime,
      source: 'resume',
      agentDefinitionId: binding.agentDefinitionId,
      binding,
    })
  } catch (error: unknown) {
    await handle?.close().catch(() => {})
    await runtime.detach().catch(() => {})
    throw error
  }
}

interface InitializeOptions {
  readonly session: Session
  readonly handle: PersistenceHandle | undefined
  readonly runtime: RuntimeSessionHandle
  readonly source: SessionStartSource
  readonly agentDefinitionId: AgentDefinitionId
  readonly binding: RuntimeBinding
}

/**
 * The shared publication tail: construct the agent, enter+announce the
 * session, enter+announce the agent. Rollback runs in reverse order.
 */
async function initialize(deps: LifecycleDeps, options: InitializeOptions): Promise<LiveExternalAgent> {
  const { session, handle, runtime, source } = options
  const lastTurn = deps.agents.turnBoundaryOf(session).lastTurn
  const records = new SessionRecordWriter(session)
  const agent = new ExternalAgent({
    hostCtx: deps.hostCtx,
    session,
    runtime,
    agentDefinitionId: options.agentDefinitionId,
    lastTurn,
    readInbox: deps.inboxHandle.readerFor(session),
    records,
  })
  let detachSession: (() => void) | undefined
  let detachAgent: (() => void) | undefined
  let scope: Scope | undefined
  try {
    detachSession = deps.sessions.enter(session)
    deps.sessions.announce(session)
    scope = agent.agentScope
    detachAgent = deps.agents.enter(agent)
    await deps.agents.announce(agent, source)
    // The ownership marker lands only after a fully published agent, so a
    // vetoed or failed announce leaves no marker in a rolled-back log.
    records.markBound(options.binding)
    // Same window for the attach-advertised config snapshot: eager attach
    // emitted `config.updated` before this writer existed; lazy attach will
    // emit the event itself on first input. Only non-empty sets record.
    const advertised = options.runtime.configOptions()
    if (advertised.length > 0) records.writeConfigOptions(advertised)
  } catch (error: unknown) {
    // Reverse rollback: agent detach → session detach → handle close →
    // agent-level teardown (driver/records/runtime detach) → scope.
    try {
      detachAgent?.()
    } catch {
      // Rollback best-effort; the primary error wins.
    }
    try {
      detachSession?.()
    } catch {
      // Rollback best-effort.
    }
    await handle?.close().catch(() => {})
    await agent.dispose().catch(() => {})
    await scope?.dispose().catch(() => {})
    throw error
  }
  const live = {
    agent,
    session,
    runtime,
    binding: options.binding,
    async dispose(): Promise<void> {
      await agent.dispose()
      try {
        detachAgent?.()
      } finally {
        try {
          detachSession?.()
        } finally {
          try {
            await handle?.close()
          } finally {
            await scope?.dispose()
          }
        }
      }
    },
  }
  return live
}
