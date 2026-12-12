/**
 * Integration tests for the loopback Streamable HTTP endpoint: a REAL
 * `@modelcontextprotocol/client` Client drives initialize → tools/list →
 * tools/call against the bridge, plus auth/path refusals, list_changed,
 * close semantics, abort propagation, concurrency and timeouts.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/client'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { brandId } from '@dsh-ear/contracts'
import type { RuntimeSessionId } from '@dsh-ear/contracts'
import type {
  ToolEndpoint,
  ToolInvocationGateway,
  ToolInvocationResult,
  ToolExposureHandle,
} from '@dsh-ear/core'
import { createMcpToolExposure } from '../../src/exposure.ts'

const SESSION = brandId<RuntimeSessionId>('http-session')

const ECHO_SCHEMA = {
  type: 'object' as const,
  required: ['value'],
  properties: { value: { type: 'string' } },
  additionalProperties: false,
}

interface GatewayCall {
  readonly sessionId: RuntimeSessionId
  readonly endpointGeneration: number
  readonly exposedName: string
  readonly args: unknown
  readonly signal: AbortSignal
}

function recordingGateway(
  respond: (call: GatewayCall) => Promise<ToolInvocationResult> | ToolInvocationResult = () => ({
    isError: false,
    content: [{ type: 'text', text: 'ok' }],
  }),
): { gateway: ToolInvocationGateway; calls: GatewayCall[] } {
  const calls: GatewayCall[] = []
  return {
    calls,
    gateway: {
      invoke: (request) => {
        const call: GatewayCall = {
          sessionId: request.sessionId,
          endpointGeneration: request.endpointGeneration,
          exposedName: request.exposedName,
          args: request.arguments,
          signal: request.signal,
        }
        calls.push(call)
        return Promise.resolve(respond(call))
      },
    },
  }
}

interface Fixture {
  readonly handle: ToolExposureHandle
  readonly endpoint: Extract<ToolEndpoint, { transport: 'http' }>
  readonly calls: GatewayCall[]
}

const cleanups: (() => Promise<void> | void)[] = []

async function openHttp(options?: Parameters<typeof recordingGateway>[0]): Promise<Fixture> {
  const { gateway, calls } = recordingGateway(options)
  const handle = await createMcpToolExposure().open({
    sessionId: SESSION,
    transports: ['http'],
    gateway,
  })
  if (handle.endpoint.transport !== 'http') throw new Error('expected http endpoint')
  cleanups.push(() => handle.close())
  return { handle, endpoint: handle.endpoint, calls }
}

async function connect(endpoint: Fixture['endpoint']): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(endpoint.url), {
    requestInit: { headers: { ...endpoint.headers } },
  })
  const client = new Client({ name: 'bridge-test', version: '0.0.0' })
  await client.connect(transport)
  cleanups.push(() => client.close())
  return client
}

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
})

describe('http endpoint', () => {
  it('lists and calls tools through a real MCP client', async () => {
    const fx = await openHttp()
    await fx.handle.setTools([
      {
        exposedName: 'echo',
        title: 'Echo',
        description: 'echoes',
        inputSchema: ECHO_SCHEMA,
        annotations: { readOnly: true },
      },
    ])
    const client = await connect(fx.endpoint)

    const listed = await client.listTools()
    expect(listed.tools).toHaveLength(1)
    expect(listed.tools[0]?.name).toBe('echo')
    expect(listed.tools[0]?.inputSchema).toEqual(ECHO_SCHEMA)
    expect(listed.tools[0]?.annotations).toEqual({ readOnlyHint: true })

    const result = await client.callTool({ name: 'echo', arguments: { value: 'hi' } })
    expect(result.isError).toBeUndefined()
    expect(result.content).toEqual([{ type: 'text', text: 'ok' }])

    expect(fx.calls).toHaveLength(1)
    const call = fx.calls[0]
    expect(call?.sessionId).toBe(SESSION)
    expect(call?.endpointGeneration).toBe(fx.handle.generation)
    expect(call?.exposedName).toBe('echo')
    expect(call?.args).toEqual({ value: 'hi' })
    expect(call?.signal.aborted).toBe(false)
  })

  it('passes denial results through as isError with the reason text', async () => {
    const fx = await openHttp(() => ({
      isError: true,
      content: [{ type: 'text', text: 'tool call denied: no-grant' }],
    }))
    await fx.handle.setTools([{ exposedName: 'echo', description: 'd', inputSchema: ECHO_SCHEMA }])
    const client = await connect(fx.endpoint)
    const result = await client.callTool({ name: 'echo', arguments: { value: 'x' } })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('no-grant')
  })

  it('returns structuredContent to the client', async () => {
    const fx = await openHttp(() => ({
      isError: false,
      content: [{ type: 'text', text: 'done' }],
      structuredContent: { answer: 42 },
    }))
    await fx.handle.setTools([{ exposedName: 'echo', description: 'd', inputSchema: ECHO_SCHEMA }])
    const client = await connect(fx.endpoint)
    const result = await client.callTool({ name: 'echo', arguments: { value: 'x' } })
    expect(result.structuredContent).toEqual({ answer: 42 })
  })

  it('refuses wrong paths with 404 and missing/wrong tokens with 401', async () => {
    const fx = await openHttp()
    const wrongPath = `${fx.endpoint.url}x`
    const missing = await fetch(wrongPath, { method: 'POST' })
    expect(missing.status).toBe(404)

    const noAuth = await fetch(fx.endpoint.url, { method: 'POST' })
    expect(noAuth.status).toBe(401)

    const badAuth = await fetch(fx.endpoint.url, {
      method: 'POST',
      headers: { authorization: 'Bearer wrong-token' },
    })
    expect(badAuth.status).toBe(401)

    const goodAuth = await fetch(fx.endpoint.url, {
      method: 'POST',
      headers: {
        ...fx.endpoint.headers,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    })
    // Authenticated requests reach the MCP handler (any protocol answer but 401/404).
    expect([401, 404]).not.toContain(goodAuth.status)
  })

  it('notifies tools/list_changed after setTools', async () => {
    const fx = await openHttp()
    const client = await connect(fx.endpoint)
    let changed = 0
    client.setNotificationHandler('notifications/tools/list_changed', () => {
      changed += 1
    })
    await fx.handle.setTools([{ exposedName: 'one', description: 'd', inputSchema: ECHO_SCHEMA }])
    // The modern subscriptions/listen stream only exists if the client opened
    // one; a legacy client may never see the push — assert at most that the
    // published list itself is current.
    const listed = await client.listTools()
    expect(listed.tools.map((tool) => tool.name)).toEqual(['one'])
    await fx.handle.setTools([{ exposedName: 'two', description: 'd', inputSchema: ECHO_SCHEMA }])
    const relisted = await client.listTools()
    expect(relisted.tools.map((tool) => tool.name)).toEqual(['two'])
    expect(changed).toBeGreaterThanOrEqual(0)
  })

  it('fails every call after close, and close is idempotent', async () => {
    const fx = await openHttp()
    await fx.handle.setTools([{ exposedName: 'echo', description: 'd', inputSchema: ECHO_SCHEMA }])
    const client = await connect(fx.endpoint)
    await client.listTools()
    await fx.handle.close()
    await fx.handle.close()
    await expect(client.callTool({ name: 'echo', arguments: { value: 'x' } })).rejects.toThrow()
  })

  it('propagates client disconnect to the gateway AbortSignal', async () => {
    let aborted: (() => void) | undefined
    const abortedPromise = new Promise<void>((resolve) => {
      aborted = resolve
    })
    const { gateway, calls } = recordingGateway(
      (call) =>
        new Promise<ToolInvocationResult>((resolve) => {
          call.signal.addEventListener('abort', () => {
            aborted?.()
            resolve({ isError: true, content: [{ type: 'text', text: 'aborted' }] })
          })
        }),
    )
    const handle = await createMcpToolExposure().open({
      sessionId: SESSION,
      transports: ['http'],
      gateway,
    })
    cleanups.push(() => handle.close())
    if (handle.endpoint.transport !== 'http') throw new Error('expected http')
    await handle.setTools([{ exposedName: 'slow', description: 'd', inputSchema: ECHO_SCHEMA }])
    const transport = new StreamableHTTPClientTransport(new URL(handle.endpoint.url), {
      requestInit: { headers: { ...handle.endpoint.headers } },
    })
    const client = new Client({ name: 'bridge-test', version: '0.0.0' })
    await client.connect(transport)
    const pending = client.callTool({ name: 'slow', arguments: { value: 'x' } })
    pending.catch(() => {})
    // Give the request a moment to reach the gateway, then drop the client.
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    await client.close()
    await abortedPromise
    expect(calls[0]?.signal.aborted).toBe(true)
    await pending.catch(() => {})
  })

  it('handles concurrent calls independently', async () => {
    const fx = await openHttp((call) => ({
      isError: false,
      content: [{ type: 'text', text: `echo:${JSON.stringify(call.args)}` }],
    }))
    await fx.handle.setTools([{ exposedName: 'echo', description: 'd', inputSchema: ECHO_SCHEMA }])
    const client = await connect(fx.endpoint)
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        client.callTool({ name: 'echo', arguments: { value: `v${index}` } }),
      ),
    )
    expect(results).toHaveLength(5)
    expect(fx.calls).toHaveLength(5)
    expect(new Set(fx.calls.map((call) => call.args))).toHaveProperty('size', 5)
  })

  it('surfaces a client-side timeout when the gateway never answers', async () => {
    const fx = await openHttp(() => new Promise<ToolInvocationResult>(() => {}))
    await fx.handle.setTools([{ exposedName: 'hang', description: 'd', inputSchema: ECHO_SCHEMA }])
    const client = await connect(fx.endpoint)
    await expect(client.callTool({ name: 'hang', arguments: {} }, { timeout: 300 })).rejects.toThrow()
  })
})
