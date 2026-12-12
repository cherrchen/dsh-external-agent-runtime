/**
 * `bin/mcp-stdio-proxy.mjs` refuses to run without a usable endpoint: missing
 * `EAR_MCP_ENDPOINT`/`EAR_MCP_TOKEN` or a non-`tcp://` scheme exits 2 with a
 * stderr diagnostic before touching stdio.
 */

import { describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const PROXY = fileURLToPath(new URL('../../bin/mcp-stdio-proxy.mjs', import.meta.url))

function runProxy(env: Record<string, string>): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [PROXY], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let stderr = ''
    child.stderr?.on('data', (d: Buffer) => {
      stderr += d.toString('utf8')
    })
    child.on('exit', (code) => resolve({ code, stderr }))
  })
}

describe('mcp-stdio-proxy environment validation', () => {
  it('exits 2 when EAR_MCP_ENDPOINT is missing', async () => {
    const { code, stderr } = await runProxy({ EAR_MCP_TOKEN: 'tok' })
    expect(code).toBe(2)
    expect(stderr).toContain('EAR_MCP_ENDPOINT')
  })

  it('exits 2 when EAR_MCP_TOKEN is missing', async () => {
    const { code, stderr } = await runProxy({ EAR_MCP_ENDPOINT: 'tcp://127.0.0.1:1' })
    expect(code).toBe(2)
    expect(stderr).toContain('EAR_MCP_TOKEN')
  })

  it('exits 2 on a non-tcp endpoint scheme', async () => {
    const { code, stderr } = await runProxy({
      EAR_MCP_ENDPOINT: 'http://127.0.0.1:1/mcp',
      EAR_MCP_TOKEN: 'tok',
    })
    expect(code).toBe(2)
    expect(stderr).toContain('unsupported scheme')
  })
})
