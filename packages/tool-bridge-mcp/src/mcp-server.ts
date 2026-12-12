/**
 * Build one `McpServer` bound to an endpoint's shared state. The server
 * advertises `tools` with `listChanged` and answers `tools/list` /
 * `tools/call` from the live descriptor list — a fresh instance per HTTP
 * request or per stdio connection, all reading the same state.
 *
 * `McpServer` is constructed WITHOUT `capabilities` so its constructor does
 * not install its `registerTool`-backed handlers; capabilities and the two
 * request handlers are then registered directly, which keeps contributed
 * JSON Schemas verbatim (no Standard-Schema conversion) and routes every
 * call through the core gateway.
 *
 * @module @dsh-ear/tool-bridge-mcp/mcp-server
 */

import { McpServer } from '@modelcontextprotocol/server'
import { invokeToolCall, type EndpointState } from './endpoint-state.ts'
import { toCallToolResult, toMcpTool } from './mcp-map.ts'

/** Protocol version label reported in `serverInfo.version`. */
const SERVER_VERSION = '1.0.0'

/**
 * Create a fresh MCP server for one serving unit (one HTTP request under
 * `createMcpHandler`, one socket connection under the stdio endpoint).
 * Handlers must be registered before `connect()`.
 */
export function createSessionMcpServer(state: EndpointState): McpServer {
  const server = new McpServer({ name: state.name, version: SERVER_VERSION })
  server.server.registerCapabilities({ tools: { listChanged: true } })
  server.server.setRequestHandler('tools/list', async () => ({
    tools: state.tools.map(toMcpTool),
  }))
  server.server.setRequestHandler('tools/call', async (request, ctx) => {
    const result = await invokeToolCall(
      state,
      request.params.name,
      request.params.arguments ?? {},
      ctx.mcpReq.signal,
    )
    return toCallToolResult(result)
  })
  return server
}
