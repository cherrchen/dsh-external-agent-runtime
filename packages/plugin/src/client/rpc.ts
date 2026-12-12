/**
 * Typed client for the `externalAgentRuntime` Remote namespace.
 *
 * The browser half has no generated Remote stub for this namespace (the
 * upstream codegen is not part of the workspace), so calls go through the
 * generic Connection RPC channel exactly the way the API Gateway's own Remote
 * client does: `connection.rpc.call('/api', '<namespace>/<method>', { args })`
 * where `args` maps each declared method parameter name to its value. The
 * host derives the wire contract from the method signature, so every method
 * here sends `{ request: <payload> }` and passes the caller's AbortSignal as
 * the cancellation channel.
 *
 * Failures surface as {@link ExternalAgentRpcError} carrying the host's
 * `RemoteError` code (`external-agent/not-found`, `external-agent/unsupported`,
 * `gateway/bad-request`, `gateway/internal`, `gateway/cancelled`) plus its
 * structured `details`.
 *
 * @module dsh-ear/client/rpc
 */

import type { ClientConnectionRpc, ConnectionRpcResult } from '@deepseek-ai/dsh-client-connection/client'
import type {
  AgentDefinition,
  AgentProbe,
  ConfigOption,
  CreateExternalSessionValue,
  PermissionOutcome,
  RuntimeBinding,
} from './wire.ts'

/** The `/api` endpoint namespace this client addresses. */
const NAMESPACE = 'externalAgentRuntime'
/** The Connection channel every API Gateway call travels on. */
const CHANNEL = '/api'

/** Failure thrown for every non-ok Remote result. */
export class ExternalAgentRpcError extends Error {
  /** Stable host-side code (`external-agent/*`, `gateway/*`). */
  readonly code: string
  /** Structured failure details the host attached, when any. */
  readonly details: Readonly<Record<string, unknown>> | undefined

  constructor(code: string, message: string, details: Readonly<Record<string, unknown>> | undefined) {
    super(message)
    this.name = 'ExternalAgentRpcError'
    this.code = code
    this.details = details
  }
}

/** Typed surface of the `externalAgentRuntime` Remote namespace. */
export interface ExternalAgentRuntimeClient {
  /** Every configured agent definition. */
  listAgents(signal?: AbortSignal): Promise<readonly AgentDefinition[]>
  /** Probe one definition without creating a session. */
  probeAgent(agentId: string, signal?: AbortSignal): Promise<AgentProbe>
  /** Create the DSH session bound to one external agent; returns its sessionId. */
  createExternalSession(agentId: string, cwd: string, signal?: AbortSignal): Promise<string>
  /** The durable binding of one session, or a not-found failure. */
  getBinding(sessionId: string, signal?: AbortSignal): Promise<RuntimeBinding>
  /** Every durable binding the host knows. */
  listBindings(signal?: AbortSignal): Promise<readonly RuntimeBinding[]>
  /** Runtime-owned config options of one external session. */
  configOptions(sessionId: string, signal?: AbortSignal): Promise<readonly ConfigOption[]>
  /** Set one runtime-owned config option; resolves to the refreshed option list. */
  setConfigOption(
    sessionId: string,
    optionId: string,
    value: string,
    signal?: AbortSignal,
  ): Promise<readonly ConfigOption[]>
  /** Answer one pending harness permission request. */
  respondToPermission(
    sessionId: string,
    requestId: string,
    outcome: PermissionOutcome,
    signal?: AbortSignal,
  ): Promise<void>
  /** Close one external session's runtime binding. */
  closeSession(sessionId: string, signal?: AbortSignal): Promise<void>
}

/**
 * Build the typed client over one Connection RPC handle.
 * @param rpc - `ctx.connection.rpc` (the generic logical-channel caller).
 * @returns the namespace client.
 */
export function createExternalAgentClient(rpc: ClientConnectionRpc): ExternalAgentRuntimeClient {
  /** Invoke one Remote method; `request` becomes the sole `args.request` field. */
  const call = async <T>(
    method: string,
    request: Readonly<Record<string, unknown>>,
    signal?: AbortSignal,
  ): Promise<T> => {
    const endpoint = `${NAMESPACE}/${method}`
    const result: ConnectionRpcResult<unknown> = await rpc.call(
      CHANNEL,
      endpoint,
      { args: { request } },
      signal,
    )
    if (!result.ok) {
      const error = result.error
      throw new ExternalAgentRpcError(
        error.code,
        error.message,
        error.details as Readonly<Record<string, unknown>> | undefined,
      )
    }
    return result.value as T
  }

  return {
    listAgents: (signal) => call<readonly AgentDefinition[]>('listAgents', {}, signal),
    probeAgent: (agentId, signal) => call<AgentProbe>('probeAgent', { agentId }, signal),
    createExternalSession: async (agentId, cwd, signal) => {
      const value = await call<CreateExternalSessionValue>('createExternalSession', { agentId, cwd }, signal)
      return value.sessionId
    },
    getBinding: (sessionId, signal) => call<RuntimeBinding>('getBinding', { sessionId }, signal),
    listBindings: (signal) => call<readonly RuntimeBinding[]>('listBindings', {}, signal),
    configOptions: (sessionId, signal) =>
      call<readonly ConfigOption[]>('configOptions', { sessionId }, signal),
    setConfigOption: (sessionId, optionId, value, signal) =>
      call<readonly ConfigOption[]>('setConfigOption', { sessionId, optionId, value }, signal),
    respondToPermission: async (sessionId, requestId, outcome, signal) => {
      await call<void>('respondToPermission', { sessionId, requestId, outcome }, signal)
    },
    closeSession: async (sessionId, signal) => {
      await call<void>('closeSession', { sessionId }, signal)
    },
  }
}
