/**
 * Per-endpoint mutable state shared by every transport serving one session's
 * contributed tools. The tool list is swapped wholesale by `setTools`; every
 * MCP server instance reads it live, so a publish is visible to the next
 * `tools/list` on any connection without per-connection bookkeeping.
 *
 * @module @dsh-ear/tool-bridge-mcp/endpoint-state
 */

import type { RuntimeSessionId } from '@dsh-ear/contracts'
import type { ExposedToolDescriptor, ToolInvocationGateway, ToolInvocationResult } from '@dsh-ear/core'

/** Everything one open endpoint needs to answer MCP requests. */
export interface EndpointState {
  /** Stable MCP server name advertised in `serverInfo` and `tools/list`. */
  readonly name: string
  readonly sessionId: RuntimeSessionId
  /** The generation this endpoint was opened at; forwarded to the gateway. */
  readonly generation: number
  readonly gateway: ToolInvocationGateway
  /** The currently published tool list (replaced, never mutated in place). */
  tools: readonly ExposedToolDescriptor[]
  /** Set by `close()`; later `tools/call` requests answer `isError`. */
  closed: boolean
}

/**
 * Create the state for one `open()` call.
 * @param name - endpoint name.
 * @param sessionId - owning runtime session.
 * @param generation - endpoint generation.
 * @param gateway - the core-side invocation gateway.
 */
export function createEndpointState(
  name: string,
  sessionId: RuntimeSessionId,
  generation: number,
  gateway: ToolInvocationGateway,
): EndpointState {
  return { name, sessionId, generation, gateway, tools: [], closed: false }
}

/** The refusal every post-close `tools/call` produces. */
export const ENDPOINT_CLOSED_TEXT = 'tool endpoint is closed'

/**
 * Authorize and execute one `tools/call` through the gateway. Never throws:
 * the gateway contract already converts every refusal into an `isError`
 * result, and a closed endpoint short-circuits before it.
 */
export async function invokeToolCall(
  state: EndpointState,
  exposedName: string,
  args: unknown,
  signal: AbortSignal,
): Promise<ToolInvocationResult> {
  if (state.closed) {
    return { isError: true, content: [{ type: 'text', text: ENDPOINT_CLOSED_TEXT }] }
  }
  return state.gateway.invoke({
    sessionId: state.sessionId,
    endpointGeneration: state.generation,
    exposedName,
    arguments: args,
    signal,
  })
}
