/**
 * `@dsh-ear/tool-bridge-mcp`: the MCP implementation of the core's
 * {@link ToolExposurePort} — session-scoped MCP endpoints (loopback
 * Streamable HTTP, or a stdio proxy relayed over loopback TCP) through
 * which a harness discovers and calls contributed tools. Every call is
 * authorized by the core gateway; this package never executes a handler
 * itself.
 *
 * @module @dsh-ear/tool-bridge-mcp
 */

export { createMcpToolExposure } from './exposure.ts'
export type { McpToolExposureOptions } from './exposure.ts'
