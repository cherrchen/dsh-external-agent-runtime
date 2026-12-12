/**
 * Integration tests for the stdio endpoint: a REAL MCP client spawned through
 * the shipped proxy bin (`StdioClientTransport` → `node mcp-stdio-proxy.mjs`
 * → loopback socket → `SocketTransport` → `McpServer`) drives the same
 * initialize → tools/list → tools/call flow as the HTTP endpoint.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { connect as netConnect } from 'node:net'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { brandId } from '@dsh-ear/contracts'
import type { RuntimeSessionId } from '@dsh-ear/contracts'
import type {
  ToolEndpoint,
  ToolInvocationGateway,
  ToolInvocationResult,
  ToolExposureHandle,
} from '@dsh-ear/core'
import { createMcpToolExposure } from '../../src/exposure.ts'

const SESSION = brandId<RuntimeSessionId>('stdio-session')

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
    content: [{ type: 'text', text: 'stdio-ok' }],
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

type StdioEndpoint = Extract<ToolEndpoint, { transport: 'stdio' }>

const cleanups: (() => Promise<void> | void)[] = []

async function openStdio(
  options?: Parameters<typeof recordingGateway>[0],
): Promise<{ handle: ToolExposureHandle; endpoint: StdioEndpoint; calls: GatewayCall[] }> {
  const { gateway, calls } = recordingGateway(options)
  const handle = await createMcpToolExposure().open({
    sessionId: SESSION,
    transports: ['stdio'],
    gateway,
  })
  if (handle.endpoint.transport !== 'stdio') throw new Error('expected stdio endpoint')
  cleanups.push(() => handle.close())
  return { handle, endpoint: handle.endpoint, calls }
}

function envOf(endpoint: StdioEndpoint, overrides: Record<string, string> = {}): Record<string, string> {
  const merged: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) merged[key] = value
  }
  for (const [key, value] of Object.entries({ ...endpoint.env, ...overrides })) {
    merged[key] = value
  }
  return merged
}

async function connect(endpoint: StdioEndpoint, envOverrides?: Record<string, string>): Promise<Client> {
  const transport = new StdioClientTransport({
    command: endpoint.command,
    args: [...endpoint.args],
    env: envOf(endpoint, envOverrides),
    stderr: 'pipe',
  })
  const client = new Client({ name: 'bridge-test', version: '0.0.0' })
  await client.connect(transport)
  cleanups.push(() => client.close())
  return client
}

afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.()
})

describe('stdio endpoint', () => {
  it('lists and calls tools through the real proxy + MCP client', async () => {
    const fx = await openStdio()
    await fx.handle.setTools([
      {
        exposedName: 'echo',
        description: 'echoes',
        inputSchema: ECHO_SCHEMA,
        annotations: { readOnly: true },
      },
    ])
    const client = await connect(fx.endpoint)

    const listed = await client.listTools()
    expect(listed.tools.map((tool) => tool.name)).toEqual(['echo'])
    expect(listed.tools[0]?.annotations).toEqual({ readOnlyHint: true })

    const result = await client.callTool({ name: 'echo', arguments: { value: 'hi' } })
    expect(result.isError).toBeUndefined()
    expect(result.content).toEqual([{ type: 'text', text: 'stdio-ok' }])

    expect(fx.calls).toHaveLength(1)
    const call = fx.calls[0]
    expect(call?.sessionId).toBe(SESSION)
    expect(call?.endpointGeneration).toBe(fx.handle.generation)
    expect(call?.exposedName).toBe('echo')
    expect(call?.args).toEqual({ value: 'hi' })
  })

  it('rejects a wrong token: the proxy dies before MCP starts', async () => {
    const fx = await openStdio()
    await fx.handle.setTools([{ exposedName: 'echo', description: 'd', inputSchema: ECHO_SCHEMA }])
    const transport = new StdioClientTransport({
      command: fx.endpoint.command,
      args: [...fx.endpoint.args],
      env: envOf(fx.endpoint, { EAR_MCP_TOKEN: 'not-the-token' }),
      stderr: 'pipe',
    })
    const client = new Client({ name: 'bridge-test', version: '0.0.0' })
    await expect(client.connect(transport)).rejects.toThrow()
  })

  it('delivers tools/list_changed to a live stdio client', async () => {
    const fx = await openStdio()
    const client = await connect(fx.endpoint)
    const changed = new Promise<void>((resolve) => {
      client.setNotificationHandler('notifications/tools/list_changed', () => resolve())
    })
    await fx.handle.setTools([{ exposedName: 'first', description: 'd', inputSchema: ECHO_SCHEMA }])
    await changed
    const listed = await client.listTools()
    expect(listed.tools.map((tool) => tool.name)).toEqual(['first'])
  })

  it('fails calls after the endpoint closes', async () => {
    const fx = await openStdio()
    await fx.handle.setTools([{ exposedName: 'echo', description: 'd', inputSchema: ECHO_SCHEMA }])
    const client = await connect(fx.endpoint)
    await client.listTools()
    await fx.handle.close()
    await expect(client.callTool({ name: 'echo', arguments: { value: 'x' } })).rejects.toThrow()
  })

  it('destroys a socket that never sends the auth line', async () => {
    const { gateway } = recordingGateway()
    const handle = await createMcpToolExposure({ authTimeoutMs: 60 }).open({
      sessionId: SESSION,
      transports: ['stdio'],
      gateway,
    })
    cleanups.push(() => handle.close())
    if (handle.endpoint.transport !== 'stdio') throw new Error('expected stdio endpoint')
    const port = Number(new URL(handle.endpoint.env.EAR_MCP_ENDPOINT ?? '').port)
    expect(port).toBeGreaterThan(0)

    const silent = netConnect({ port, host: '127.0.0.1' })
    const closed = new Promise<void>((resolve) => silent.once('close', () => resolve()))
    await closed
    expect(silent.destroyed).toBe(true)
  })

  it('destroys a socket dribbling a partial auth line past the deadline', async () => {
    const { gateway } = recordingGateway()
    const handle = await createMcpToolExposure({ authTimeoutMs: 60 }).open({
      sessionId: SESSION,
      transports: ['stdio'],
      gateway,
    })
    cleanups.push(() => handle.close())
    if (handle.endpoint.transport !== 'stdio') throw new Error('expected stdio endpoint')
    const port = Number(new URL(handle.endpoint.env.EAR_MCP_ENDPOINT ?? '').port)

    const dribbler = netConnect({ port, host: '127.0.0.1' })
    dribbler.once('connect', () => dribbler.write('{"earMcpAuth": "partial'))
    const closed = new Promise<void>((resolve) => dribbler.once('close', () => resolve()))
    await closed
    expect(dribbler.destroyed).toBe(true)
  })

  it('propagates proxy disconnect to the gateway AbortSignal', async () => {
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
      transports: ['stdio'],
      gateway,
    })
    cleanups.push(() => handle.close())
    if (handle.endpoint.transport !== 'stdio') throw new Error('expected stdio')
    await handle.setTools([{ exposedName: 'slow', description: 'd', inputSchema: ECHO_SCHEMA }])
    const client = await connect(handle.endpoint)
    const pending = client.callTool({ name: 'slow', arguments: { value: 'x' } })
    pending.catch(() => {})
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    await client.close()
    await abortedPromise
    expect(calls[0]?.signal.aborted).toBe(true)
    await pending.catch(() => {})
  })
})
