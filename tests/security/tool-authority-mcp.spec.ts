/**
 * Security contract tests for the Tool Contribution API exercised end-to-end
 * through the REAL MCP bridge: `@dsh-ear/tool-bridge-mcp` serves each session's
 * loopback Streamable HTTP endpoint and a real `@modelcontextprotocol/client`
 * Client drives initialize → tools/list → tools/call. Every authority decision
 * — attach, grant, revoke, expiry, exhaustion, disposal, session close,
 * per-session isolation — is verified across the wire, not through the
 * in-process gateway. The schema-validation case runs the plugin's real ajv
 * validator so the whole production path is covered.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/client'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { brandId } from '@dsh-ear/contracts'
import type {
  ContributedToolName,
  JsonSchemaObject,
  RuntimeSessionHandle,
  RuntimeSessionId,
  ToolContributor,
  ToolContributorId,
  ToolGrant,
  ToolGrantOptions,
  ToolHandler,
  ToolRegistration,
} from '@dsh-ear/contracts'
import { createMcpToolExposure } from '@dsh-ear/tool-bridge-mcp'
import type { SchemaValidatorPort, ToolEndpoint, ToolExposurePort } from '@dsh-ear/core'
import { createSchemaValidator } from '../../packages/plugin/src/schema-validator.ts'
import { makeCapabilities, makeFixture } from '../support/fixture.ts'
import type { Fixture } from '../support/fixture.ts'

const SCHEMA: JsonSchemaObject = {
  type: 'object',
  required: ['value'],
  properties: { value: { type: 'string' } },
  additionalProperties: false,
}

function toolName(value: string): ContributedToolName {
  return brandId<ContributedToolName>(value)
}

function contributorId(value: string): ToolContributorId {
  return brandId<ToolContributorId>(value)
}

const OK_HANDLER: ToolHandler = async () => ({
  content: [{ type: 'text' as const, text: 'ok' }],
})

interface McpFixture {
  readonly f: Fixture
  /** sessionId → the endpoint the core recorded for that session's open(). */
  readonly endpoints: Map<RuntimeSessionId, ToolEndpoint>
  readonly clients: Client[]
}

const fixtures: McpFixture[] = []

/**
 * A fixture whose ToolExposurePort is the real MCP bridge (http transport),
 * wrapped only to record which endpoint each session got.
 */
function mcpFixture(options?: { schemaValidator?: SchemaValidatorPort }): McpFixture {
  const endpoints = new Map<RuntimeSessionId, ToolEndpoint>()
  const inner = createMcpToolExposure()
  const port: ToolExposurePort = {
    transports: inner.transports,
    open: async (request) => {
      const handle = await inner.open(request)
      endpoints.set(request.sessionId, handle.endpoint)
      return handle
    },
  }
  const f = makeFixture({
    capabilities: makeCapabilities({ injection: 'live', transports: ['http'] }),
    exposurePort: port,
    ...(options?.schemaValidator !== undefined ? { schemaValidator: options.schemaValidator } : {}),
  })
  const fx: McpFixture = { f, endpoints, clients: [] }
  fixtures.push(fx)
  return fx
}

async function openSession(fx: McpFixture): Promise<RuntimeSessionHandle> {
  return fx.f.service.createSession({ agentId: fx.f.agent.id, cwd: '/w' })
}

interface Attached {
  readonly contributor: ToolContributor
  readonly registration: ToolRegistration
  readonly grant: ToolGrant | null
}

/** Register + attach (+ optionally grant) one tool; grant defaults to on. */
async function attachTool(
  fx: McpFixture,
  session: RuntimeSessionHandle,
  options?: {
    contributor?: string
    name?: string
    handler?: ToolHandler
    grant?: ToolGrantOptions | false
  },
): Promise<Attached> {
  const contributor = fx.f.service.tools.contributor(contributorId(options?.contributor ?? 'c.sec'))
  const registration = contributor.register(
    {
      name: toolName(options?.name ?? 'echo'),
      description: 'security spec tool',
      inputSchema: SCHEMA,
    },
    options?.handler ?? OK_HANDLER,
  )
  await contributor.attach(session.id, registration.toolId)
  const grant =
    options?.grant === false ? null : contributor.grant(session.id, registration.toolId, options?.grant)
  return { contributor, registration, grant }
}

/** Connect a real MCP client to the session's recorded http endpoint. */
async function connect(fx: McpFixture, session: RuntimeSessionHandle): Promise<Client> {
  const endpoint = fx.endpoints.get(session.id)
  if (endpoint === undefined) throw new Error('no endpoint recorded for session')
  if (endpoint.transport !== 'http') {
    throw new Error(`expected an http endpoint, got ${endpoint.transport}`)
  }
  const transport = new StreamableHTTPClientTransport(new URL(endpoint.url), {
    requestInit: { headers: { ...endpoint.headers } },
  })
  const client = new Client({ name: 'ear-security-spec', version: '0.0.0' })
  await client.connect(transport)
  fx.clients.push(client)
  return client
}

async function exposedNames(client: Client): Promise<string[]> {
  return (await client.listTools()).tools.map((tool) => tool.name)
}

async function onlyExposedName(client: Client): Promise<string> {
  const names = await exposedNames(client)
  expect(names).toHaveLength(1)
  const first = names[0]
  if (first === undefined) throw new Error('endpoint published no tools')
  return first
}

function contentText(result: { content: unknown }): string {
  return JSON.stringify(result.content)
}

function expectDenied(result: { isError?: boolean | undefined; content: unknown }, reason: string): void {
  expect(result.isError).toBe(true)
  expect(contentText(result)).toContain(`tool call denied: ${reason}`)
}

afterEach(async () => {
  while (fixtures.length > 0) {
    const fx = fixtures.pop()
    if (fx === undefined) break
    for (const client of fx.clients.splice(0)) {
      await client.close().catch(() => {})
    }
    await fx.f.service.dispose()
  }
})

describe('tool authority over the real MCP bridge', () => {
  it('publishes no endpoint and no tools when nothing is attached', async () => {
    const fx = mcpFixture()
    const session = await openSession(fx)
    expect(fx.f.runtime.createdSessions[0]?.toolEndpoints).toEqual([])
    expect(fx.f.runtime.endpointUpdates).toEqual([])
    expect(fx.endpoints.size).toBe(0)
    await session.close()
  })

  it('lists only attached tools and refuses names that were never attached', async () => {
    const hiddenHandler = vi.fn(OK_HANDLER)
    const fx = mcpFixture()
    const session = await openSession(fx)
    const contributor = fx.f.service.tools.contributor(contributorId('c.pub'))
    const attached = contributor.register(
      { name: toolName('echo'), description: 'd', inputSchema: SCHEMA },
      OK_HANDLER,
    )
    contributor.register({ name: toolName('hidden'), description: 'd', inputSchema: SCHEMA }, hiddenHandler)
    await contributor.attach(session.id, attached.toolId)
    contributor.grant(session.id, attached.toolId)

    const client = await connect(fx, session)
    const names = await exposedNames(client)
    expect(names).toEqual(['c_pub__echo'])

    const hidden = await client.callTool({
      name: 'c_pub__hidden',
      arguments: { value: 'x' },
    })
    expectDenied(hidden, 'unknown-tool')
    const bogus = await client.callTool({ name: 'no_such_tool', arguments: {} })
    expectDenied(bogus, 'unknown-tool')
    expect(hiddenHandler).not.toHaveBeenCalled()
    await session.close()
  })

  it('refuses a call on an attached-but-ungranted tool', async () => {
    const handler = vi.fn(OK_HANDLER)
    const fx = mcpFixture()
    const session = await openSession(fx)
    await attachTool(fx, session, { name: 'nogrant', handler, grant: false })

    const client = await connect(fx, session)
    const name = await onlyExposedName(client)
    const result = await client.callTool({ name, arguments: { value: 'x' } })
    expectDenied(result, 'no-grant')
    expect(handler).not.toHaveBeenCalled()
    await session.close()
  })

  it('keeps sessions isolated: per-session endpoints, tokens and authority', async () => {
    const seen: { sessionId: string; value: unknown }[] = []
    const handler =
      (tag: string): ToolHandler =>
      async (args, context) => {
        seen.push({ sessionId: String(context.sessionId), value: args.value })
        return { content: [{ type: 'text' as const, text: `from-${tag}` }] }
      }
    const fx = mcpFixture()
    const sessionA = await openSession(fx)
    const sessionB = await openSession(fx)
    await attachTool(fx, sessionA, { contributor: 'c.isoA', name: 'tool-a', handler: handler('A') })
    await attachTool(fx, sessionB, { contributor: 'c.isoB', name: 'tool-b', handler: handler('B') })

    const clientA = await connect(fx, sessionA)
    const clientB = await connect(fx, sessionB)
    const nameA = await onlyExposedName(clientA)
    const nameB = await onlyExposedName(clientB)
    expect(nameA).not.toBe(nameB)

    const resA = await clientA.callTool({ name: nameA, arguments: { value: 'a' } })
    const resB = await clientB.callTool({ name: nameB, arguments: { value: 'b' } })
    expect(contentText(resA)).toContain('from-A')
    expect(contentText(resB)).toContain('from-B')
    expect(seen).toEqual([
      { sessionId: String(sessionA.id), value: 'a' },
      { sessionId: String(sessionB.id), value: 'b' },
    ])

    // Session B's client cannot reach session A's tool name.
    const cross = await clientB.callTool({ name: nameA, arguments: { value: 'x' } })
    expectDenied(cross, 'unknown-tool')

    // Session B's bearer token does not open session A's endpoint.
    const endpointA = fx.endpoints.get(sessionA.id)
    const endpointB = fx.endpoints.get(sessionB.id)
    if (endpointA?.transport !== 'http' || endpointB?.transport !== 'http') {
      throw new Error('expected http endpoints')
    }
    const swapped = await fetch(endpointA.url, {
      method: 'POST',
      headers: { ...endpointB.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    })
    expect(swapped.status).toBe(401)

    await sessionA.close()
    await sessionB.close()
  })

  it('refuses a previously-working call after the grant is revoked', async () => {
    const handler = vi.fn(OK_HANDLER)
    const fx = mcpFixture()
    const session = await openSession(fx)
    const { contributor, registration, grant } = await attachTool(fx, session, {
      name: 'revocable',
      handler,
    })
    if (grant === null) throw new Error('expected a grant')

    const client = await connect(fx, session)
    const name = await onlyExposedName(client)
    const first = await client.callTool({ name, arguments: { value: 'x' } })
    expect(first.isError).toBeUndefined()

    contributor.revoke(grant.grantId)
    const second = await client.callTool({ name, arguments: { value: 'x' } })
    expectDenied(second, 'grant-revoked')
    expect(handler).toHaveBeenCalledTimes(1)
    expect(registration.toolId).toBeDefined()
    await session.close()
  })

  it('unpublishes and refuses a tool when its contributor is disposed', async () => {
    const doomedHandler = vi.fn(OK_HANDLER)
    const keeperHandler = vi.fn(OK_HANDLER)
    const fx = mcpFixture()
    const session = await openSession(fx)
    const doomed = await attachTool(fx, session, {
      contributor: 'c.doomed',
      name: 'doomed',
      handler: doomedHandler,
    })
    await attachTool(fx, session, {
      contributor: 'c.keeper',
      name: 'keeper',
      handler: keeperHandler,
    })

    const client = await connect(fx, session)
    const names = await exposedNames(client)
    expect(names).toHaveLength(2)
    const doomedName = names.find((n) => n.includes('doomed'))
    const keeperName = names.find((n) => n.includes('keeper'))
    if (doomedName === undefined || keeperName === undefined) {
      throw new Error(`unexpected published names: ${names.join(', ')}`)
    }

    await doomed.contributor.dispose()
    // dispose() awaits the endpoint republish, so the new list is already live.
    expect(await exposedNames(client)).toEqual([keeperName])

    const denied = await client.callTool({ name: doomedName, arguments: { value: 'x' } })
    expectDenied(denied, 'unknown-tool')
    const kept = await client.callTool({ name: keeperName, arguments: { value: 'x' } })
    expect(kept.isError).toBeUndefined()
    expect(doomedHandler).not.toHaveBeenCalled()
    await session.close()
  })

  it('closes the endpoint entirely when the last attached tool is disposed', async () => {
    const fx = mcpFixture()
    const session = await openSession(fx)
    const { contributor } = await attachTool(fx, session, { name: 'lastone' })

    const client = await connect(fx, session)
    const name = await onlyExposedName(client)
    const ok = await client.callTool({ name, arguments: { value: 'x' } })
    expect(ok.isError).toBeUndefined()

    await contributor.dispose()
    await expect(client.callTool({ name, arguments: { value: 'x' } })).rejects.toThrow()
    await session.close()
  })

  it('derives distinct exposed names for colliding contributors and routes each call', async () => {
    const fx = mcpFixture()
    const session = await openSession(fx)
    // 'c.one' and 'c_one' sanitize to the same contributor prefix.
    await attachTool(fx, session, {
      contributor: 'c.one',
      name: 'same',
      handler: async () => ({ content: [{ type: 'text' as const, text: 'alpha' }] }),
    })
    await attachTool(fx, session, {
      contributor: 'c_one',
      name: 'same',
      handler: async () => ({ content: [{ type: 'text' as const, text: 'beta' }] }),
    })

    const client = await connect(fx, session)
    const names = await exposedNames(client)
    expect(names).toHaveLength(2)
    expect(new Set(names).size).toBe(2)
    expect(names.some((n) => n.endsWith('_2'))).toBe(true)

    const results = await Promise.all(
      names.map((name) => client.callTool({ name, arguments: { value: 'x' } })),
    )
    const texts = results.map((r) => contentText(r)).sort()
    expect(texts[0]).toContain('alpha')
    expect(texts[1]).toContain('beta')
    await session.close()
  })

  it('denies expired grants and exhausted maxCalls over the wire', async () => {
    const handler = vi.fn(OK_HANDLER)
    const fx = mcpFixture()
    const session = await openSession(fx)
    const { contributor, registration } = await attachTool(fx, session, {
      name: 'budget',
      handler,
      grant: { expiresAt: fx.f.host.clock.now() + 1_000 },
    })

    const client = await connect(fx, session)
    const name = await onlyExposedName(client)
    const first = await client.callTool({ name, arguments: { value: 'x' } })
    expect(first.isError).toBeUndefined()

    fx.f.host.clock.advance(2_000)
    const expired = await client.callTool({ name, arguments: { value: 'x' } })
    expectDenied(expired, 'grant-expired')

    contributor.grant(session.id, registration.toolId, { maxCalls: 1 })
    const allowed = await client.callTool({ name, arguments: { value: 'x' } })
    expect(allowed.isError).toBeUndefined()
    const exhausted = await client.callTool({ name, arguments: { value: 'x' } })
    expectDenied(exhausted, 'grant-exhausted')
    expect(handler).toHaveBeenCalledTimes(2)
    await session.close()
  })

  it('fails every call once the session is closed', async () => {
    const fx = mcpFixture()
    const session = await openSession(fx)
    await attachTool(fx, session, { name: 'closer' })

    const client = await connect(fx, session)
    const name = await onlyExposedName(client)
    const ok = await client.callTool({ name, arguments: { value: 'x' } })
    expect(ok.isError).toBeUndefined()

    await session.close()
    await expect(client.callTool({ name, arguments: { value: 'x' } })).rejects.toThrow()
    await expect(client.listTools()).rejects.toThrow()
    expect(fx.f.runtime.liveSessions).toBe(0)
  })

  it('enforces maxCalls under concurrent wire calls', async () => {
    const gate = new Promise<void>((resolve) => setTimeout(resolve, 50))
    let calls = 0
    const fx = mcpFixture()
    const session = await openSession(fx)
    await attachTool(fx, session, {
      name: 'limited',
      handler: async () => {
        calls += 1
        await gate
        return { content: [{ type: 'text' as const, text: 'ok' }] }
      },
      grant: { maxCalls: 2 },
    })

    const client = await connect(fx, session)
    const name = await onlyExposedName(client)
    const results = await Promise.all(
      Array.from({ length: 5 }, () => client.callTool({ name, arguments: { value: 'x' } })),
    )
    const succeeded = results.filter((r) => r.isError !== true)
    const exhausted = results.filter((r) => {
      const text = contentText(r)
      return text.includes('tool call denied: grant-exhausted')
    })
    expect(succeeded).toHaveLength(2)
    expect(exhausted).toHaveLength(3)
    expect(calls).toBe(2)
    await session.close()
  })

  it('validates call arguments with the real ajv schema validator', async () => {
    const handler = vi.fn(OK_HANDLER)
    const fx = mcpFixture({ schemaValidator: createSchemaValidator() })
    const session = await openSession(fx)
    await attachTool(fx, session, { name: 'strict', handler })

    const client = await connect(fx, session)
    const name = await onlyExposedName(client)

    const wrongType = await client.callTool({ name, arguments: { value: 42 } })
    expectDenied(wrongType, 'invalid-arguments')
    const missing = await client.callTool({ name, arguments: {} })
    expectDenied(missing, 'invalid-arguments')
    const extra = await client.callTool({
      name,
      arguments: { value: 'ok', unexpected: true },
    })
    expectDenied(extra, 'invalid-arguments')
    expect(handler).not.toHaveBeenCalled()

    const good = await client.callTool({ name, arguments: { value: 'ok' } })
    expect(good.isError).toBeUndefined()
    expect(handler).toHaveBeenCalledTimes(1)
    await session.close()
  })
})
