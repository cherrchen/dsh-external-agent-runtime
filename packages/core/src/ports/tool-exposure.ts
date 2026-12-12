/**
 * Tool Exposure Port (the driven half of Tool Contribution): publishes the
 * authorized-to-be-seen tools of one session as a harness-consumable endpoint
 * (for ACP: an MCP server). The exposure layer never decides authority; every
 * invocation comes back through {@link ToolInvocationGateway}, where the core
 * re-checks registration, attachment, grant and session state.
 *
 * @module @dsh-ear/core/ports/tool-exposure
 */

import type {
  JsonSchemaObject,
  JsonValue,
  OutputContent,
  RuntimeSessionId,
  ToolEndpointTransport,
} from '@dsh-ear/contracts'

/** A harness-consumable tool endpoint descriptor. */
export type ToolEndpoint =
  | {
      readonly kind: 'mcp'
      readonly transport: 'stdio'
      readonly name: string
      readonly command: string
      readonly args: readonly string[]
      readonly env: Readonly<Record<string, string>>
    }
  | {
      readonly kind: 'mcp'
      readonly transport: 'http' | 'sse'
      readonly name: string
      readonly url: string
      readonly headers: Readonly<Record<string, string>>
    }

/** One tool as published on an endpoint. */
export interface ExposedToolDescriptor {
  /** Endpoint-unique name the harness sees. */
  readonly exposedName: string
  readonly title?: string
  readonly description: string
  readonly inputSchema: JsonSchemaObject
  readonly outputSchema?: JsonSchemaObject
  readonly annotations?: Readonly<Record<string, boolean>>
}

/** Result returned to the harness for one invocation. */
export interface ToolInvocationResult {
  readonly content: readonly OutputContent[]
  readonly structuredContent?: JsonValue
  readonly isError: boolean
}

/** The core-side entry every endpoint invocation must pass through. */
export interface ToolInvocationGateway {
  /**
   * Authorize and execute one invocation. Never throws: refusals and failures
   * become `isError` results carrying a stable reason.
   */
  invoke(request: {
    readonly sessionId: RuntimeSessionId
    /** Endpoint generation the call arrived on; stale generations are refused. */
    readonly endpointGeneration: number
    readonly exposedName: string
    readonly arguments: unknown
    readonly signal: AbortSignal
  }): Promise<ToolInvocationResult>
}

/** One session's live endpoint. */
export interface ToolExposureHandle {
  readonly endpoint: ToolEndpoint
  readonly generation: number
  /** Replace the published tool list. */
  setTools(tools: readonly ExposedToolDescriptor[]): Promise<void>
  /** Tear down the endpoint; later calls on it fail. Idempotent. */
  close(): Promise<void>
}

/** Tool Exposure Port. */
export interface ToolExposurePort {
  /** Transports this implementation can serve. */
  readonly transports: readonly ToolEndpointTransport[]
  /**
   * Open an endpoint for one session over one of the requested transports.
   * @throws RuntimeError `UNSUPPORTED` when no requested transport can be served.
   */
  open(request: {
    readonly sessionId: RuntimeSessionId
    readonly transports: readonly ToolEndpointTransport[]
    readonly gateway: ToolInvocationGateway
  }): Promise<ToolExposureHandle>
}
