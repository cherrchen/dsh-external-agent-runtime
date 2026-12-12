/**
 * Tool endpoint translation: framework `ToolEndpoint`s → ACP `McpServer`s.
 * ACP v1 accepts MCP servers only at session create/load/resume
 * (`session-start` injection); there is no live-update method.
 *
 * @module @dsh-ear/adapter-acp/protocol/mcp-servers
 */

import type { McpServer } from '@agentclientprotocol/sdk'
import type { ToolEndpoint } from '@dsh-ear/core'

/**
 * Map host tool endpoints to the `mcpServers` array of `session/new`,
 * `session/load` and `session/resume`. An empty input yields `[]` — the
 * default zero-injection posture (AD-05).
 */
export function toMcpServers(endpoints: readonly ToolEndpoint[]): McpServer[] {
  return endpoints.map((endpoint): McpServer => {
    if (endpoint.transport === 'stdio') {
      return {
        name: endpoint.name,
        command: endpoint.command,
        args: [...endpoint.args],
        env: Object.entries(endpoint.env).map(([name, value]) => ({ name, value })),
      }
    }
    const headers = Object.entries(endpoint.headers).map(([name, value]) => ({ name, value }))
    return endpoint.transport === 'http'
      ? { type: 'http', name: endpoint.name, url: endpoint.url, headers }
      : { type: 'sse', name: endpoint.name, url: endpoint.url, headers }
  })
}
