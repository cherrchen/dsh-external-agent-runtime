/**
 * Loopback stdio endpoint for one session's contributed tools.
 *
 * The harness spawns the package's proxy bin as its MCP server; the proxy
 * is a byte pipe to this endpoint's loopback TCP port. Each accepted
 * connection must first present the endpoint token on an auth line; after
 * that it speaks newline-delimited JSON-RPC through a {@link SocketTransport}
 * bound to a fresh `McpServer`.
 *
 * @module @dsh-ear/tool-bridge-mcp/stdio-endpoint
 */

import { createServer, type Server } from 'node:net'
import type { Socket } from 'node:net'
import type { McpServer } from '@modelcontextprotocol/server'
import type { ToolEndpoint, ToolExposureHandle } from '@dsh-ear/core'
import { mintToken, tokenEquals } from './auth.ts'
import type { EndpointState } from './endpoint-state.ts'
import { createSessionMcpServer } from './mcp-server.ts'
import { SocketTransport } from './socket-transport.ts'

/** JSON field the proxy's first line must carry. */
const AUTH_FIELD = 'earMcpAuth'
/** Cap on the pre-auth line so a hostile local peer cannot grow it forever. */
const MAX_AUTH_LINE = 8192
/** Deadline for the auth line; silent sockets are destroyed. */
const PRE_AUTH_TIMEOUT_MS = 10_000

interface LiveConnection {
  readonly socket: Socket
  readonly server: McpServer
}

interface LiveStdioEndpoint {
  readonly server: Server
  readonly connections: Set<LiveConnection>
  readonly sockets: Set<Socket>
}

/** Options for {@link openStdioEndpoint}. */
export interface StdioEndpointOptions {
  /**
   * Milliseconds a socket may stay silent before the auth line; the socket
   * is destroyed when the deadline passes. Defaults to 10s.
   */
  readonly authTimeoutMs?: number | undefined
}

/**
 * Open the stdio endpoint for `state`.
 * @param proxyPath - absolute path of the proxy script the harness executes.
 * @param options - optional overrides (mainly a shorter auth deadline in tests).
 * @returns the exposure handle the core publishes and later closes.
 */
export async function openStdioEndpoint(
  state: EndpointState,
  proxyPath: string,
  options: StdioEndpointOptions = {},
): Promise<ToolExposureHandle> {
  const token = mintToken()
  const live = await listen(state, token, options.authTimeoutMs ?? PRE_AUTH_TIMEOUT_MS)
  const port = livePort(live.server)
  const endpoint: ToolEndpoint = {
    kind: 'mcp',
    transport: 'stdio',
    name: state.name,
    command: process.execPath,
    args: [proxyPath],
    env: {
      EAR_MCP_ENDPOINT: `tcp://127.0.0.1:${port}`,
      EAR_MCP_TOKEN: token,
    },
  }
  return new StdioEndpointHandle(endpoint, state.generation, live, state)
}

function livePort(server: Server): number {
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('tool endpoint server has no TCP address')
  }
  return address.port
}

async function listen(
  state: EndpointState,
  token: string,
  authTimeoutMs: number,
): Promise<LiveStdioEndpoint> {
  const connections = new Set<LiveConnection>()
  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})
    accept(state, token, socket, connections, authTimeoutMs)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  return { server, connections, sockets }
}

/**
 * Read the auth line, then hand the socket to a fresh MCP server. Bytes past
 * the first newline are carried into the transport so nothing is dropped.
 * A socket that has not completed the auth line within `authTimeoutMs` is
 * destroyed — the deadline covers a dribbling partial line too, not only a
 * fully silent peer.
 */
function accept(
  state: EndpointState,
  token: string,
  socket: Socket,
  connections: Set<LiveConnection>,
  authTimeoutMs: number,
): void {
  // Buffer, not string: a multi-byte UTF-8 character may straddle chunks and
  // only the byte-level newline is framing-relevant.
  let buffered: Buffer | undefined
  const authDeadline = setTimeout(() => socket.destroy(), authTimeoutMs)
  const clearDeadline = (): void => clearTimeout(authDeadline)
  socket.once('close', clearDeadline)
  const onData = (chunk: Buffer): void => {
    buffered = buffered === undefined ? chunk : Buffer.concat([buffered, chunk])
    const newline = buffered.indexOf(0x0a)
    if (newline === -1) {
      if (buffered.length > MAX_AUTH_LINE) socket.destroy()
      return
    }
    const line = buffered.subarray(0, newline).toString('utf8')
    const rest = buffered.subarray(newline + 1)
    socket.removeListener('data', onData)
    clearDeadline()
    if (!authorized(line, token)) {
      socket.destroy()
      return
    }
    void attach(state, socket, rest, connections)
  }
  socket.on('data', onData)
}

function authorized(line: string, token: string): boolean {
  try {
    const parsed: unknown = JSON.parse(line)
    if (typeof parsed !== 'object' || parsed === null) return false
    const candidate = (parsed as Record<string, unknown>)[AUTH_FIELD]
    return typeof candidate === 'string' && tokenEquals(candidate, token)
  } catch {
    return false
  }
}

async function attach(
  state: EndpointState,
  socket: Socket,
  initial: Buffer,
  connections: Set<LiveConnection>,
): Promise<void> {
  const transport = new SocketTransport(socket, initial)
  const server = createSessionMcpServer(state)
  const connection: LiveConnection = { socket, server }
  connections.add(connection)
  socket.on('close', () => connections.delete(connection))
  try {
    await server.connect(transport)
  } catch {
    connections.delete(connection)
    socket.destroy()
  }
}

class StdioEndpointHandle implements ToolExposureHandle {
  private isClosed = false
  private closePromise: Promise<void> | undefined

  constructor(
    readonly endpoint: ToolEndpoint,
    readonly generation: number,
    private readonly live: LiveStdioEndpoint,
    private readonly state: EndpointState,
  ) {}

  async setTools(tools: Parameters<ToolExposureHandle['setTools']>[0]): Promise<void> {
    if (this.isClosed) return
    this.state.tools = [...tools]
    for (const connection of this.live.connections) {
      try {
        connection.server.sendToolListChanged()
      } catch {
        // Not yet initialized or already closing — the next tools/list
        // still sees the new list; refresh is best-effort by contract.
      }
    }
  }

  close(): Promise<void> {
    this.closePromise ??= this.teardown()
    return this.closePromise
  }

  private async teardown(): Promise<void> {
    this.isClosed = true
    this.state.closed = true
    for (const connection of [...this.live.connections]) {
      try {
        await connection.server.close()
      } catch {
        // already gone
      }
      connection.socket.destroy()
    }
    this.live.connections.clear()
    for (const socket of this.live.sockets) socket.destroy()
    this.live.sockets.clear()
    await new Promise<void>((resolve) => {
      this.live.server.close(() => resolve())
    })
  }
}
