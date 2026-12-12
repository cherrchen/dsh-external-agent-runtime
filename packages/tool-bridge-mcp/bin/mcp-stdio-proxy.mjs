#!/usr/bin/env node
/**
 * MCP stdio proxy for `@dsh-ear/tool-bridge-mcp`.
 *
 * The harness spawns this script as the session's MCP server. It is a
 * deliberately dumb byte pipe: MCP stdio framing (newline-delimited
 * JSON-RPC) is forwarded verbatim to the host's loopback endpoint, so the
 * proxy needs no MCP implementation of its own — only `node:net`.
 *
 * Environment (set by the endpoint descriptor):
 *   EAR_MCP_ENDPOINT  tcp://127.0.0.1:<port>   — the host's loopback listener
 *   EAR_MCP_TOKEN     <token>                  — the endpoint's bearer secret
 *
 * Protocol: on connect the proxy writes one auth line
 * `{"earMcpAuth":"<token>"}`; the host validates it in constant time and
 * then treats everything after the first newline as the MCP stream.
 */

import { connect } from 'node:net'
import process from 'node:process'

const endpoint = process.env.EAR_MCP_ENDPOINT
const token = process.env.EAR_MCP_TOKEN

if (endpoint === undefined || token === undefined) {
  process.stderr.write('mcp-stdio-proxy: EAR_MCP_ENDPOINT and EAR_MCP_TOKEN are required\n')
  process.exit(2)
}

let target
try {
  target = new URL(endpoint)
} catch {
  process.stderr.write(`mcp-stdio-proxy: invalid EAR_MCP_ENDPOINT ${endpoint}\n`)
  process.exit(2)
}
if (target.protocol !== 'tcp:') {
  process.stderr.write(`mcp-stdio-proxy: unsupported scheme ${target.protocol}\n`)
  process.exit(2)
}

const socket = connect({ host: target.hostname, port: Number(target.port) })

socket.on('connect', () => {
  socket.write(`${JSON.stringify({ earMcpAuth: token })}\n`)
  process.stdin.pipe(socket)
  socket.pipe(process.stdout)
})

socket.on('error', () => {
  process.exit(1)
})
socket.on('close', () => {
  process.exit(0)
})

process.stdin.on('end', () => {
  socket.end()
})
process.stdout.on('error', () => {
  process.exit(0)
})
