/**
 * Loopback Streamable HTTP endpoint for one session's contributed tools.
 *
 * One `node:http` server per endpoint on `127.0.0.1` with an ephemeral port
 * serves exactly one unguessable path; every request must also carry the
 * endpoint's Bearer token (constant-time compare). Requests are bridged into
 * the SDK's web-standard `createMcpHandler`, which owns protocol-era
 * negotiation, request classification and `subscriptions/listen`.
 *
 * @module @dsh-ear/tool-bridge-mcp/http-endpoint
 */

import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Socket } from 'node:net'
import { Readable } from 'node:stream'
import { createMcpHandler, type McpHttpHandler } from '@modelcontextprotocol/server'
import type { ToolEndpoint, ToolExposureHandle } from '@dsh-ear/core'
import { mintToken, tokenEquals } from './auth.ts'
import type { EndpointState } from './endpoint-state.ts'
import { createSessionMcpServer } from './mcp-server.ts'

/** Path prefix every endpoint URL lives under. */
const PATH_PREFIX = '/ear-mcp/'

interface LiveHttpEndpoint {
  readonly server: Server
  readonly handler: McpHttpHandler
  readonly sockets: Set<Socket>
}

/**
 * Open the HTTP endpoint for `state` and resolve once it is listening.
 * @returns the exposure handle the core publishes and later closes.
 */
export async function openHttpEndpoint(state: EndpointState): Promise<ToolExposureHandle> {
  const endpointId = randomUUID()
  const token = mintToken()
  const path = `${PATH_PREFIX}${endpointId}`

  const live = await listen(state, path, token)
  const endpoint: ToolEndpoint = {
    kind: 'mcp',
    transport: 'http',
    name: state.name,
    url: `http://127.0.0.1:${livePort(live.server)}${path}`,
    headers: { authorization: `Bearer ${token}` },
  }
  return new HttpEndpointHandle(endpoint, state.generation, live, state)
}

function livePort(server: Server): number {
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('tool endpoint server has no TCP address')
  }
  return address.port
}

async function listen(state: EndpointState, path: string, token: string): Promise<LiveHttpEndpoint> {
  // One fresh McpServer per HTTP request — the entry's per-request model.
  const handler = createMcpHandler(() => createSessionMcpServer(state), {
    legacy: 'stateless',
  })
  const sockets = new Set<Socket>()
  const server = createServer((req, res) => {
    void serveRequest(handler, path, token, req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => {})
  })
  server.on('clientError', (_error, socket) => socket.destroy())
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  return { server, handler, sockets }
}

async function serveRequest(
  handler: McpHttpHandler,
  path: string,
  token: string,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const pathname = pathnameOf(req.url)
  if (pathname !== path) {
    res.writeHead(404).end()
    return
  }
  if (!authorized(req, token)) {
    res.writeHead(401, { 'www-authenticate': 'Bearer' }).end()
    return
  }
  const abort = new AbortController()
  const onSocketClose = (): void => abort.abort()
  req.socket.once('close', onSocketClose)
  try {
    const response = await handler.fetch(toWebRequest(req, abort.signal))
    await writeResponse(res, response)
  } finally {
    req.socket.removeListener('close', onSocketClose)
  }
}

function pathnameOf(url: string | undefined): string {
  if (url === undefined) return '/'
  try {
    return new URL(url, 'http://127.0.0.1').pathname
  } catch {
    return url.split('?')[0] ?? '/'
  }
}

function authorized(req: IncomingMessage, token: string): boolean {
  const header = req.headers.authorization
  if (header === undefined || !header.startsWith('Bearer ')) return false
  return tokenEquals(header.slice('Bearer '.length), token)
}

function toWebRequest(req: IncomingMessage, signal: AbortSignal): Request {
  const headers = new Headers()
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue
    headers.set(name, Array.isArray(value) ? value.join(', ') : value)
  }
  const method = req.method ?? 'GET'
  const hasBody = method !== 'GET' && method !== 'HEAD'
  const init: RequestInit & { duplex?: 'half' } = {
    method,
    headers,
    signal,
    ...(hasBody
      ? {
          body: Readable.toWeb(req) as unknown as NonNullable<RequestInit['body']>,
          duplex: 'half' as const,
        }
      : {}),
  }
  return new Request(`http://127.0.0.1${req.url ?? '/'}`, init)
}

async function writeResponse(res: ServerResponse, response: Response): Promise<void> {
  const headers: Record<string, string> = {}
  response.headers.forEach((value, name) => {
    headers[name] = value
  })
  res.writeHead(response.status, headers)
  if (response.body === null) {
    res.end()
    return
  }
  await new Promise<void>((resolve, reject) => {
    const stream = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream)
    stream.on('error', reject)
    res.on('error', reject)
    res.on('close', resolve)
    stream.pipe(res)
  })
}

class HttpEndpointHandle implements ToolExposureHandle {
  private isClosed = false
  private closePromise: Promise<void> | undefined

  constructor(
    readonly endpoint: ToolEndpoint,
    readonly generation: number,
    private readonly live: LiveHttpEndpoint,
    private readonly state: EndpointState,
  ) {}

  async setTools(tools: Parameters<ToolExposureHandle['setTools']>[0]): Promise<void> {
    if (this.isClosed) return
    this.state.tools = [...tools]
    this.live.handler.notify.toolsChanged()
  }

  close(): Promise<void> {
    this.closePromise ??= this.teardown()
    return this.closePromise
  }

  private async teardown(): Promise<void> {
    this.isClosed = true
    this.state.closed = true
    await this.live.handler.close().catch(() => {})
    for (const socket of this.live.sockets) socket.destroy()
    this.live.sockets.clear()
    await new Promise<void>((resolve) => {
      this.live.server.close(() => resolve())
      // Connections already destroyed above; the callback still fires once
      // the listening socket is released.
      this.live.server.closeAllConnections?.()
    })
  }
}
