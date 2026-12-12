/**
 * RuntimeService: the composition root of the runtime core — wires the
 * registries, the session map, the tool authority and the driven ports into
 * the {@link ExternalAgentRuntimeApi} surface plus `dispose()`.
 *
 * @module @dsh-ear/core/application/runtime-service
 */

import { RuntimeError, brandId } from '@dsh-ear/contracts'
import type {
  AgentDefinition,
  AgentDefinitionId,
  AgentProbe,
  CreateSessionRequest,
  ExternalAgentRuntimeApi,
  RuntimeBinding,
  RuntimeId,
  RuntimeSessionHandle,
  RuntimeSessionId,
  ToolAuditRecord,
  ToolContributionApi,
} from '@dsh-ear/contracts'
import type { AgentRuntimePort } from '../ports/agent-runtime.ts'
import type { HostServices } from '../ports/host-capability.ts'
import type { BindingStore, AgentDefinitionSource } from '../ports/persistence.ts'
import type { SchemaValidatorPort } from '../ports/schema-validator.ts'
import type { ToolExposurePort } from '../ports/tool-exposure.ts'
import { AgentRegistry } from './agent-registry.ts'
import { RuntimeRegistry } from './runtime-registry.ts'
import { RuntimeSession, type RuntimeSessionDeps } from './runtime-session.ts'
import { ToolAuthority } from './tool-authority.ts'

/** Options for {@link createRuntimeService}. */
export interface RuntimeServiceOptions {
  /** Every runtime adapter available to the service. */
  readonly runtimes: readonly AgentRuntimePort[]
  /** Where agent definitions come from. */
  readonly agents: AgentDefinitionSource
  /** Durable binding store. */
  readonly bindings: BindingStore
  /** Host services (clock, ids, logger, optional fileSystem/terminals). */
  readonly host: HostServices
  /** JSON Schema validator for contributed-tool inputs. */
  readonly schemaValidator: SchemaValidatorPort
  /** Tool endpoint publisher; absent means contributed tools stay `unavailable`. */
  readonly toolExposure?: ToolExposurePort
  /** How long `cancel()` waits for the harness before force-closing the connection. */
  readonly cancelGraceMs?: number
  /** Default per-call deadline for contributed tools. */
  readonly defaultToolTimeoutMs?: number
  /** Test/diagnostic hook invoked once per tool execution attempt. */
  readonly onAudit?: (record: ToolAuditRecord) => void
}

/** The runtime service: the application port plus lifecycle disposal. */
export interface RuntimeService extends ExternalAgentRuntimeApi {
  /** Detach every session (bindings stay `active`) and release all resources. */
  dispose(): Promise<void>
}

class RuntimeServiceImpl implements RuntimeService {
  private readonly agents: AgentRegistry
  private readonly runtimes: RuntimeRegistry
  private readonly bindings: BindingStore
  private readonly host: HostServices
  private readonly toolAuthority: ToolAuthority
  private readonly sessions = new Map<RuntimeSessionId, RuntimeSession>()
  private readonly pendingCreates = new Set<RuntimeSessionId>()
  private readonly pendingResumes = new Map<RuntimeSessionId, Promise<RuntimeSession>>()
  private readonly sessionDeps: RuntimeSessionDeps
  private disposed = false

  constructor(options: RuntimeServiceOptions) {
    this.agents = new AgentRegistry(options.agents)
    this.runtimes = new RuntimeRegistry(options.runtimes)
    this.bindings = options.bindings
    this.host = options.host
    this.toolAuthority = new ToolAuthority({
      sessions: (id) => this.sessions.get(id),
      host: options.host,
      schemaValidator: options.schemaValidator,
      ...(options.toolExposure !== undefined ? { toolExposure: options.toolExposure } : {}),
      defaultToolTimeoutMs: options.defaultToolTimeoutMs ?? 60_000,
      ...(options.onAudit !== undefined ? { onAudit: options.onAudit } : {}),
    })
    this.sessionDeps = {
      host: options.host,
      bindings: options.bindings,
      agents: this.agents,
      runtimes: this.runtimes,
      toolAuthority: this.toolAuthority,
      ...(options.toolExposure !== undefined ? { toolExposure: options.toolExposure } : {}),
      cancelGraceMs: options.cancelGraceMs ?? 10_000,
      serviceDisposed: () => this.disposed,
    }
  }

  get tools(): ToolContributionApi {
    return this.toolAuthority
  }

  // ------------------------------------------------------------------
  // ExternalAgentRuntimeApi
  // ------------------------------------------------------------------

  listAgents(): readonly AgentDefinition[] {
    this.assertAlive()
    return this.agents.list()
  }

  async probeAgent(agentId: AgentDefinitionId, signal?: AbortSignal): Promise<AgentProbe> {
    this.assertAlive()
    const definition = this.agents.get(agentId)
    const runtime = this.requireRuntime(definition.runtimeId)
    return runtime.probe(definition, this.host, signal)
  }

  async createSession(request: CreateSessionRequest): Promise<RuntimeSessionHandle> {
    this.assertAlive()
    const definition = this.agents.get(request.agentId)
    const runtime = this.requireRuntime(definition.runtimeId)
    const sessionId = request.sessionId ?? brandId<RuntimeSessionId>(this.host.ids.mint('session'))
    if (this.sessions.has(sessionId) || this.pendingCreates.has(sessionId)) {
      throw new RuntimeError('CONFLICT', `session ${sessionId} already exists`, {
        details: { sessionId },
      })
    }
    this.pendingCreates.add(sessionId)
    try {
      const existing = await this.bindings.get(sessionId)
      if (existing !== undefined) {
        throw new RuntimeError('CONFLICT', `a binding for ${sessionId} already exists`, {
          details: { sessionId },
        })
      }
      return await this.doCreate(sessionId, definition, runtime, request)
    } finally {
      this.pendingCreates.delete(sessionId)
    }
  }

  async resumeSession(
    sessionId: RuntimeSessionId,
    options?: { signal?: AbortSignal; attach?: 'eager' | 'lazy' },
  ): Promise<RuntimeSessionHandle> {
    this.assertAlive()
    const live = this.sessions.get(sessionId)
    if (live !== undefined) {
      const state = live.snapshot().state
      if (state !== 'closed' && state !== 'failed') {
        // Eager resume of a detached (or still starting) session attaches now;
        // attached states resolve immediately inside `attach`.
        if (options?.attach !== 'lazy') await live.attach()
        return live
      }
    }
    const binding = await this.bindings.get(sessionId)
    if (binding === undefined) {
      throw new RuntimeError('NOT_FOUND', `no binding for session ${sessionId}`, {
        details: { sessionId },
      })
    }
    if (binding.status === 'closed') {
      throw new RuntimeError('INVALID_STATE', `binding for ${sessionId} is closed`, {
        details: { sessionId },
      })
    }
    if (binding.status === 'unrecoverable') {
      throw new RuntimeError('RESUME_UNAVAILABLE', `binding for ${sessionId} is unrecoverable`, {
        details: { sessionId },
      })
    }
    let pending = this.pendingResumes.get(sessionId)
    if (pending === undefined) {
      pending = this.doResume(sessionId, binding, options?.attach)
      this.pendingResumes.set(sessionId, pending)
      const clear = (): void => {
        if (this.pendingResumes.get(sessionId) === pending) {
          this.pendingResumes.delete(sessionId)
        }
      }
      pending.then(clear, clear)
    }
    return pending
  }

  getSession(sessionId: RuntimeSessionId): RuntimeSessionHandle | undefined {
    return this.sessions.get(sessionId)
  }

  getBinding(sessionId: RuntimeSessionId): Promise<RuntimeBinding | undefined> {
    this.assertAlive()
    return this.bindings.get(sessionId)
  }

  listBindings(): Promise<readonly RuntimeBinding[]> {
    this.assertAlive()
    return this.bindings.list()
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    for (const session of [...this.sessions.values()]) {
      try {
        await session.detach()
      } catch (error) {
        this.host.logger.warn('session detach during service dispose failed', {
          sessionId: session.id,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    this.disposed = true
    try {
      await this.toolAuthority.dispose()
    } catch (error) {
      this.host.logger.warn('tool authority dispose failed', {
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  // ------------------------------------------------------------------
  // Internals
  // ------------------------------------------------------------------

  private async doCreate(
    sessionId: RuntimeSessionId,
    definition: AgentDefinition,
    runtime: AgentRuntimePort,
    request: CreateSessionRequest,
  ): Promise<RuntimeSession> {
    const now = this.host.clock.now()
    const session = new RuntimeSession({
      id: sessionId,
      binding: {
        sessionId,
        runtimeId: definition.runtimeId,
        agentDefinitionId: definition.id,
        cwd: request.cwd,
        resumeStrategy: 'resume',
        ...(request.host !== undefined ? { host: request.host } : {}),
        status: 'active',
        createdAt: now,
        updatedAt: now,
        revision: 0,
      },
      definition,
      runtime,
      mode: 'create',
      deps: this.sessionDeps,
    })
    this.sessions.set(sessionId, session)
    try {
      await session.createAndAttach(request)
      return session
    } catch (error) {
      this.sessions.delete(sessionId)
      throw error
    }
  }

  private async doResume(
    sessionId: RuntimeSessionId,
    binding: RuntimeBinding,
    attach: 'eager' | 'lazy' | undefined,
  ): Promise<RuntimeSession> {
    const definition = this.agents.find(binding.agentDefinitionId)
    if (definition === undefined) {
      throw new RuntimeError('NOT_FOUND', `agent definition ${binding.agentDefinitionId} no longer exists`, {
        details: { agentDefinitionId: binding.agentDefinitionId },
      })
    }
    const runtime = this.requireRuntime(binding.runtimeId)
    const session = new RuntimeSession({
      id: sessionId,
      binding,
      definition,
      runtime,
      mode: 'resume',
      deps: this.sessionDeps,
    })
    this.sessions.set(sessionId, session)
    if (attach === 'lazy') return session
    await session.attach()
    return session
  }

  private requireRuntime(runtimeId: RuntimeId): AgentRuntimePort {
    const runtime = this.runtimes.get(runtimeId)
    if (runtime === undefined) {
      throw new RuntimeError('NOT_FOUND', `no runtime registered as ${runtimeId}`, {
        details: { runtimeId },
      })
    }
    return runtime
  }

  private assertAlive(): void {
    if (this.disposed) {
      throw new RuntimeError('INVALID_STATE', 'runtime service is disposed')
    }
  }
}

/**
 * Compose the runtime core: registries over the given runtimes and agent
 * definitions, the session map, tool authority and the driven ports.
 * @param options - the composition inputs.
 * @returns the runtime service.
 * @throws RuntimeError `CONFLICT` on duplicate runtime ids.
 */
export function createRuntimeService(options: RuntimeServiceOptions): RuntimeService {
  return new RuntimeServiceImpl(options)
}
