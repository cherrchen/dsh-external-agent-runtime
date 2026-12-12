/**
 * Regression: the accept loop must not leave the socket paused after the
 * auth line. A client that writes its first MCP message in a later TCP
 * segment (the normal case — the proxy sends auth first, MCP bytes after)
 * depends on 'data' events resuming after the transport takes over.
 */

import { describe, expect, it } from 'vitest'
import { connect } from 'node:net'
import { brandId } from '@dsh-ear/contracts'
import type { RuntimeSessionId } from '@dsh-ear/contracts'
import type { ToolInvocationGateway } from '@dsh-ear/core'
import { createMcpToolExposure } from '../../src/exposure.ts'

describe('stdio endpoint auth hand-off', () => {
  it('answers an initialize sent after the auth line in a separate segment', async () => {
    const gateway: ToolInvocationGateway = {
      invoke: () => Promise.resolve({ isError: false, content: [{ type: 'text', text: 'ok' }] }),
    }
    const handle = await createMcpToolExposure().open({
      sessionId: brandId<RuntimeSessionId>('handoff'),
      transports: ['stdio'],
      gateway,
    })
    const endpoint = handle.endpoint
    if (endpoint.transport !== 'stdio') throw new Error('expected stdio endpoint')
    const target = new URL(endpoint.env.EAR_MCP_ENDPOINT!)
    const token = endpoint.env.EAR_MCP_TOKEN!

    const socket = connect({ host: target.hostname, port: Number(target.port) })
    const received: string[] = []
    socket.on('data', (d) => received.push(d.toString('utf8')))
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve)
      socket.once('error', reject)
    })
    socket.write(`${JSON.stringify({ earMcpAuth: token })}\n`)
    // Let the server finish the auth → attach → transport.start() hand-off
    // before the first MCP bytes arrive, mirroring the real proxy timing.
    await new Promise((resolve) => setTimeout(resolve, 300))
    socket.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          capabilities: {},
          clientInfo: { name: 'handoff', version: '0' },
        },
      })}\n`,
    )
    await new Promise((resolve) => setTimeout(resolve, 1000))
    socket.destroy()
    await handle.close()

    const reply = received.join('')
    expect(reply).toContain('"id":1')
    expect(reply).toContain('"serverInfo"')
  }, 10000)
})
