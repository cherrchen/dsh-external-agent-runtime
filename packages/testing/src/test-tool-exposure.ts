/**
 * TestToolExposure: a {@link ToolExposurePort} double that records every
 * opened endpoint and published tool list, and lets a test invoke an exposed
 * name through the gateway exactly like a harness would — including with a
 * stale endpoint generation.
 *
 * @module @dsh-ear/testing/test-tool-exposure
 */

import type { RuntimeSessionId, ToolEndpointTransport } from '@dsh-ear/contracts'
import type {
  ExposedToolDescriptor,
  ToolEndpoint,
  ToolExposureHandle,
  ToolExposurePort,
  ToolInvocationGateway,
  ToolInvocationResult,
} from '@dsh-ear/core'

export interface ExposureOpenRecord {
  readonly sessionId: RuntimeSessionId
  readonly transports: readonly ToolEndpointTransport[]
  readonly gateway: ToolInvocationGateway
}

export interface ExposureInvocationRecord {
  readonly sessionId: RuntimeSessionId
  readonly endpointGeneration: number
  readonly exposedName: string
  readonly result: ToolInvocationResult
}

export class TestExposureHandle implements ToolExposureHandle {
  readonly endpoint: ToolEndpoint
  private tools: readonly ExposedToolDescriptor[] = []
  private isClosed = false

  constructor(
    readonly generation: number,
    readonly sessionId: RuntimeSessionId,
    transports: readonly ToolEndpointTransport[],
    private readonly owner: TestToolExposure,
  ) {
    this.endpoint =
      transports.includes('http') || !transports.includes('stdio')
        ? {
            kind: 'mcp',
            transport: 'http',
            name: `test-tools-${generation}`,
            url: `http://127.0.0.1:0/test-tools/${generation}`,
            headers: {},
          }
        : {
            kind: 'mcp',
            transport: 'stdio',
            name: `test-tools-${generation}`,
            command: 'test-mcp-stdio',
            args: [],
            env: {},
          }
  }

  get publishedTools(): readonly ExposedToolDescriptor[] {
    return this.tools
  }

  get closed(): boolean {
    return this.isClosed
  }

  setTools(tools: readonly ExposedToolDescriptor[]): Promise<void> {
    this.tools = [...tools]
    this.owner.recordPublish(this)
    return Promise.resolve()
  }

  close(): Promise<void> {
    if (!this.isClosed) {
      this.isClosed = true
      this.owner.recordClose(this)
      const error = this.owner.closeError
      if (error !== undefined) return Promise.reject(error)
    }
    return Promise.resolve()
  }
}

/**
 * The exposure port double. Generations increase per `open`; the latest open
 * handle per session is the one a harness would currently hold.
 */
export class TestToolExposure implements ToolExposurePort {
  readonly transports: readonly ToolEndpointTransport[]
  readonly opens: ExposureOpenRecord[] = []
  readonly publishes: {
    readonly sessionId: RuntimeSessionId
    readonly generation: number
    readonly tools: readonly ExposedToolDescriptor[]
  }[] = []
  readonly invocations: ExposureInvocationRecord[] = []
  /** Every handle ever closed, oldest first — pairs with `opens` for leak checks. */
  readonly closedHandles: TestExposureHandle[] = []
  /** While set, `TestExposureHandle.close()` rejects with this error. */
  closeError: Error | undefined

  private generationCounter = 0
  private readonly handlesBySession = new Map<RuntimeSessionId, TestExposureHandle[]>()

  constructor(transports: readonly ToolEndpointTransport[] = ['http']) {
    this.transports = [...transports]
  }

  open(request: {
    readonly sessionId: RuntimeSessionId
    readonly transports: readonly ToolEndpointTransport[]
    readonly gateway: ToolInvocationGateway
  }): Promise<ToolExposureHandle> {
    this.generationCounter += 1
    const handle = new TestExposureHandle(this.generationCounter, request.sessionId, request.transports, this)
    this.opens.push({
      sessionId: request.sessionId,
      transports: request.transports,
      gateway: request.gateway,
    })
    const list = this.handlesBySession.get(request.sessionId) ?? []
    list.push(handle)
    this.handlesBySession.set(request.sessionId, list)
    return Promise.resolve(handle)
  }

  /** Every handle ever opened for `sessionId`, oldest first. */
  handles(sessionId: RuntimeSessionId): readonly TestExposureHandle[] {
    return this.handlesBySession.get(sessionId) ?? []
  }

  /** The latest (current) handle for `sessionId`, if any. */
  currentHandle(sessionId: RuntimeSessionId): TestExposureHandle | undefined {
    const list = this.handlesBySession.get(sessionId)
    return list?.[list.length - 1]
  }

  /** Tools on the current handle of `sessionId`. */
  publishedTools(sessionId: RuntimeSessionId): readonly ExposedToolDescriptor[] {
    return this.currentHandle(sessionId)?.publishedTools ?? []
  }

  recordPublish(handle: TestExposureHandle): void {
    this.publishes.push({
      sessionId: handle.sessionId,
      generation: handle.generation,
      tools: handle.publishedTools,
    })
  }

  recordClose(handle: TestExposureHandle): void {
    this.closedHandles.push(handle)
  }

  /**
   * Invoke `exposedName` through the session's current endpoint gateway, the
   * way a harness would. `options.generation` overrides the endpoint
   * generation (use an older one to simulate a stale call).
   */
  async invoke(
    sessionId: RuntimeSessionId,
    exposedName: string,
    args: unknown = {},
    options?: { generation?: number; signal?: AbortSignal },
  ): Promise<ToolInvocationResult> {
    const handle = this.currentHandle(sessionId)
    const open = [...this.opens].reverse().find((record) => record.sessionId === sessionId)
    if (handle === undefined || open === undefined) {
      throw new Error(`no tool endpoint for session ${sessionId}`)
    }
    const generation = options?.generation ?? handle.generation
    const result = await open.gateway.invoke({
      sessionId,
      endpointGeneration: generation,
      exposedName,
      arguments: args,
      signal: options?.signal ?? new AbortController().signal,
    })
    this.invocations.push({ sessionId, endpointGeneration: generation, exposedName, result })
    return result
  }
}
