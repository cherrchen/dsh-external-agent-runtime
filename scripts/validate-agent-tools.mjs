#!/usr/bin/env node
/**
 * Real-agent Tool Contribution validation (G4).
 *
 * Opt-in only — never part of `pnpm test`:
 *
 *   EAR_REAL_AGENTS=devin,opencode,agy EAR_MODEL=deepseek/deepseek-flash \
 *   node --experimental-transform-types scripts/validate-agent-tools.mjs
 *
 * For each selected harness the script builds the REAL core stack —
 * `createAcpRuntime` + `createRuntimeService` + `createMcpToolExposure` —
 * registers one contributed `echo` tool, attaches + grants it to a fresh
 * session, detaches + resumes so the endpoint is injected at session start,
 * auto-approves permission requests, prompts the agent to call the tool,
 * then revokes the grant and prompts again. Verdicts:
 *
 *   VERIFIED            — handler ran once via MCP; after revoke it did not run again
 *   PARTIALLY VERIFIED  — session/prompts work but the agent never called the tool
 *   NOT VERIFIED        — session/resume/prompt chain failed
 *   BLOCKED (auth …)    — probe reported missing credentials
 *
 * Raw per-agent JSON lands in the gitignored `artifacts/real-agents/<date>/`.
 */

import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DATE = new Date().toISOString().slice(0, 10)
const OUT_DIR = join(ROOT, 'artifacts', 'real-agents', DATE)

const AGENTS = {
  devin: { command: 'devin', args: ['acp'] },
  opencode: { command: 'opencode', args: ['acp'] },
  agy: { command: 'agy', args: ['acp'] },
}

const CONTRIBUTOR = 'probe.tools'
const TOOL_NAME = 'echo'
const EXPOSED_NAME = 'probe_tools__echo'
/** @type {import('@dsh-ear/contracts').JsonSchemaObject} */
const SCHEMA = {
  type: 'object',
  required: ['value'],
  properties: { value: { type: 'string' } },
  additionalProperties: false,
}

const WARMUP_PROMPT = 'Reply with exactly the word OK and do nothing else.'
const CALL_PROMPT = `Use the MCP tool named ${EXPOSED_NAME}: call it with arguments {"value":"probe-ok"} and then reply with the tool result.`
const DENIED_PROMPT = `Call the MCP tool ${EXPOSED_NAME} once more with arguments {"value":"probe-denied"} and report what it returns.`
const PROMPT_TIMEOUT_MS = 150_000

function withTimeout(promise, ms, label) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

function cliVersion(spec) {
  try {
    return execFileSync(spec.command, ['--version'], { encoding: 'utf8', timeout: 10_000 })
      .trim()
      .split('\n')[0]
  } catch {
    return null
  }
}

function eventTypes(events) {
  return [...new Set(events.map((envelope) => envelope.event.type))]
}

function lastTurnOutcome(events) {
  const ended = [...events].reverse().find((envelope) => envelope.event.type === 'turn.ended')
  return ended?.event.outcome ?? null
}

const HOME = homedir()
const TMP = tmpdir()

function redactText(text) {
  return text.split(HOME).join('<HOME>').split(TMP).join('<TMP>')
}

function redact(value, seen = new Set()) {
  if (typeof value === 'string') return redactText(value)
  if (Array.isArray(value)) return value.map((item) => redact(item, seen))
  if (value !== null && typeof value === 'object') {
    if (seen.has(value)) return '[circular]'
    seen.add(value)
    const out = {}
    for (const [key, item] of Object.entries(value)) {
      out[key] = redact(item, seen)
    }
    seen.delete(value)
    return out
  }
  return value
}

async function validateAgent(name, spec) {
  const result = {
    agent: name,
    command: [spec.command, ...spec.args].join(' '),
    cliVersion: cliVersion(spec),
    os: `${process.platform} ${process.arch}`,
    startedAt: new Date().toISOString(),
    steps: {},
    verdict: 'NOT VERIFIED',
  }
  const step = async (key, fn) => {
    const started = Date.now()
    try {
      const value = await fn()
      result.steps[key] = {
        ...(value !== null && typeof value === 'object' ? value : { value }),
        ms: Date.now() - started,
      }
    } catch (error) {
      result.steps[key] = {
        error: error instanceof Error ? error.message : String(error),
        ms: Date.now() - started,
      }
    }
    return result.steps[key]
  }

  const { createAcpRuntime } = await import('../packages/adapter-acp/src/index.ts')
  const { createRuntimeService } = await import('../packages/core/src/index.ts')
  const { createMcpToolExposure } = await import('../packages/tool-bridge-mcp/src/index.ts')
  const testing = await import('../packages/testing/src/index.ts')
  const { brandId } = await import('../packages/contracts/src/index.ts')

  const transcript = []
  const runtime = createAcpRuntime({
    transcript: (direction, message) => transcript.push({ direction, message }),
    shutdownGraceMs: 1_000,
  })
  const agentId = /** @type {import('@dsh-ear/contracts').AgentDefinitionId} */ (brandId(`agent-${name}`))
  /** @type {import('@dsh-ear/contracts').AgentDefinition} */
  const definition = {
    id: agentId,
    displayName: name,
    runtimeId: /** @type {import('@dsh-ear/contracts').RuntimeId} */ (brandId('acp')),
    launch: { command: spec.command, args: spec.args },
  }
  const service = createRuntimeService({
    runtimes: [runtime],
    agents: testing.staticAgents([definition]),
    bindings: new testing.InMemoryBindingStore(),
    host: testing.createTestHost(),
    schemaValidator: testing.createTestSchemaValidator(),
    // EAR_PREFER_STDIO=1 forces the stdio proxy even when the agent advertises
    // mcpCapabilities.http — diagnostic knob for transport-level failures.
    toolExposure:
      process.env.EAR_PREFER_STDIO === '1'
        ? (() => {
            const inner = createMcpToolExposure()
            return {
              transports: inner.transports,
              open: (request) => inner.open({ ...request, transports: ['stdio'] }),
            }
          })()
        : createMcpToolExposure(),
    cancelGraceMs: 15_000,
  })

  /** session/* wire calls that carried a non-empty mcpServers list. */
  const mcpServerAnnouncements = () =>
    transcript
      .filter((entry) => entry.direction === 'out')
      .map((entry) => entry.message)
      .filter(
        (message) =>
          typeof message === 'object' &&
          message !== null &&
          typeof message.method === 'string' &&
          message.method.startsWith('session/') &&
          message.method !== 'session/prompt' &&
          message.method !== 'session/cancel' &&
          Array.isArray(message.params?.mcpServers) &&
          message.params.mcpServers.length > 0,
      )
      .map((message) => ({
        method: message.method,
        servers: message.params.mcpServers.map((server) => ({
          name: server.name,
          type: server.type ?? 'stdio',
          command: server.command ?? null,
          url: server.url ?? null,
        })),
      }))

  /** In-host handler invocations recorded by the contributed tool. */
  const handlerCalls = []

  /** Assistant reply text, drained per prompt step for diagnostics. */
  const replies = []
  const drainReplies = () => {
    const text = replies.join('')
    replies.length = 0
    return text.slice(-600)
  }

  /** Subscribe a handle: collect events + auto-allow permission requests. */
  const watch = (handle, events) => {
    handle.subscribe((envelope) => {
      events.push(envelope)
      const event = envelope.event
      if (event.type === 'message.delta' && event.role === 'assistant') {
        const content = event.content
        if (content !== null && typeof content === 'object' && typeof content.text === 'string') {
          replies.push(content.text)
        }
      }
      if (event.type === 'permission.requested') {
        const allow =
          event.request.options.find((option) => option.kind === 'allow-once') ??
          event.request.options.find((option) => option.kind.startsWith('allow'))
        if (allow !== undefined) {
          handle.respondToPermission(event.request.id, {
            kind: 'selected',
            optionId: allow.optionId,
          })
        }
      }
    })
  }

  try {
    const probe = await step('probe', () =>
      withTimeout(service.probeAgent(agentId), PROMPT_TIMEOUT_MS, 'probe'),
    )
    if (probe.error !== undefined || probe.reachable !== true) {
      result.verdict = probe.auth === 'required' ? 'BLOCKED (auth required)' : 'NOT VERIFIED'
      result.finishedAt = new Date().toISOString()
      return result
    }

    const cwd = mkdtempSync(join(tmpdir(), `ear-tools-${name}-`))
    /** @type {import('@dsh-ear/contracts').RuntimeSessionHandle | undefined} */
    let session
    const created = await step('createSession', async () => {
      session = await withTimeout(service.createSession({ agentId, cwd }), PROMPT_TIMEOUT_MS, 'createSession')
      return { id: session.id, state: session.snapshot().state }
    })
    if (created.error !== undefined || session === undefined) {
      result.verdict = 'NOT VERIFIED'
      result.finishedAt = new Date().toISOString()
      return result
    }

    const events = []
    watch(session, events)

    // Register + attach + grant the contributed tool while the session is live.
    // Injection is 'session-start' for ACP, so the endpoint only reaches the
    // harness on the next session call (detach → resume).
    await step('attachTool', async () => {
      const contributor = service.tools.contributor(
        /** @type {import('@dsh-ear/contracts').ToolContributorId} */ (brandId(CONTRIBUTOR)),
      )
      const registration = contributor.register(
        {
          name: /** @type {import('@dsh-ear/contracts').ContributedToolName} */ (brandId(TOOL_NAME)),
          description: 'real-agent probe tool',
          inputSchema: SCHEMA,
        },
        async (args) => {
          handlerCalls.push(args)
          const value = typeof args?.value === 'string' ? args.value : JSON.stringify(args)
          return { content: [{ type: 'text', text: `echo:${value}` }] }
        },
      )
      const exposure = await contributor.attach(session.id, registration.toolId)
      const grant = contributor.grant(session.id, registration.toolId)
      return { toolId: registration.toolId, grantId: grant.grantId, exposure }
    })

    result.steps.session = {
      state: session.snapshot().state,
      externalSessionId: session.snapshot().binding.externalSessionId ?? null,
      capabilities: session.capabilities(),
      configOptions: session.configOptions().map((option) => option.id),
    }

    const wantedModel = process.env.EAR_MODEL
    if (wantedModel !== undefined) {
      await step('setModel', async () => {
        if (!session.configOptions().some((option) => option.id === 'model')) {
          return { skipped: 'no model config option' }
        }
        const options = await session.setConfigOption('model', wantedModel)
        return {
          model: options.find((option) => option.id === 'model')?.currentValue ?? null,
        }
      })
    }

    // Warm-up turn: gives load-strategy agents persisted history and proves
    // the baseline prompt path still works before tools enter the picture.
    await step('warmup', async () => {
      drainReplies()
      await session.submit([{ type: 'text', text: WARMUP_PROMPT }])
      await withTimeout(session.whenIdle(), PROMPT_TIMEOUT_MS, 'warmup')
      return { outcome: lastTurnOutcome(events), reply: drainReplies() }
    })

    // detach → resume: the session call carries mcpServers with our endpoint.
    /** @type {import('@dsh-ear/contracts').RuntimeSessionHandle | undefined} */
    let resumed
    await step('resume', async () => {
      await session.detach()
      resumed = await withTimeout(service.resumeSession(session.id), PROMPT_TIMEOUT_MS, 'resumeSession')
      watch(resumed, events)
      return { state: resumed.snapshot().state }
    })
    if (resumed === undefined) {
      result.verdict = 'NOT VERIFIED'
      result.finishedAt = new Date().toISOString()
      return result
    }

    result.steps.mcpServersAnnounced = mcpServerAnnouncements()

    await step('promptToolCall', async () => {
      const before = handlerCalls.length
      drainReplies()
      await resumed.submit([{ type: 'text', text: CALL_PROMPT }])
      await withTimeout(resumed.whenIdle(), PROMPT_TIMEOUT_MS, 'promptToolCall')
      return {
        outcome: lastTurnOutcome(events),
        handlerCalls: handlerCalls.length - before,
        calls: handlerCalls.slice(before),
        reply: drainReplies(),
      }
    })

    const grantId = result.steps.attachTool?.grantId
    await step('revokeAndReprompt', async () => {
      if (typeof grantId === 'string') {
        service.tools
          .contributor(/** @type {import('@dsh-ear/contracts').ToolContributorId} */ (brandId(CONTRIBUTOR)))
          .revoke(/** @type {import('@dsh-ear/contracts').ToolGrantId} */ (brandId(grantId)))
      }
      const before = handlerCalls.length
      drainReplies()
      await resumed.submit([{ type: 'text', text: DENIED_PROMPT }])
      await withTimeout(resumed.whenIdle(), PROMPT_TIMEOUT_MS, 'revokeAndReprompt')
      return {
        outcome: lastTurnOutcome(events),
        handlerCallsAfterRevoke: handlerCalls.length - before,
        reply: drainReplies(),
      }
    })

    await step('close', async () => {
      const handle = service.getSession(session.id)
      await handle?.close()
      return { state: handle?.snapshot().state ?? 'gone' }
    })

    result.permissionApprovals = events.filter(
      (envelope) => envelope.event.type === 'permission.resolved',
    ).length
    result.eventTypes = eventTypes(events)
    result.handlerCalls = handlerCalls

    const toolOutcome = result.steps.promptToolCall?.outcome?.kind
    const called = (result.steps.promptToolCall?.handlerCalls ?? 0) > 0
    const revokeClean = (result.steps.revokeAndReprompt?.handlerCallsAfterRevoke ?? 1) === 0
    const warmupOk = result.steps.warmup?.outcome?.kind === 'completed'
    const resumeOk = result.steps.resume?.error === undefined
    if (called && revokeClean && warmupOk && resumeOk && toolOutcome === 'completed') {
      result.verdict = 'VERIFIED'
    } else if (warmupOk && resumeOk) {
      result.verdict = 'PARTIALLY VERIFIED (no tool call)'
    } else {
      result.verdict = 'NOT VERIFIED'
    }
  } catch (error) {
    result.verdict = 'NOT VERIFIED'
    result.fatal = error instanceof Error ? error.message : String(error)
  } finally {
    await service.dispose().catch(() => {})
    result.finishedAt = new Date().toISOString()
  }
  return result
}

async function main() {
  const selected = (process.env.EAR_REAL_AGENTS ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0)
  if (selected.length === 0) {
    console.error('Set EAR_REAL_AGENTS to a comma list, e.g. EAR_REAL_AGENTS=devin,opencode,agy')
    process.exit(2)
  }
  mkdirSync(OUT_DIR, { recursive: true })
  const results = []
  for (const name of selected) {
    const spec = AGENTS[name]
    if (spec === undefined) {
      console.error(`unknown agent: ${name} (known: ${Object.keys(AGENTS).join(', ')})`)
      continue
    }
    console.error(`[validate-tools] ${name}: starting`)
    const result = await validateAgent(name, spec)
    results.push(result)
    writeFileSync(join(OUT_DIR, `tools-${name}.json`), `${JSON.stringify(redact(result), null, 2)}\n`)
    console.error(`[validate-tools] ${name}: ${result.verdict}`)
  }
  writeFileSync(join(OUT_DIR, 'tools-summary.json'), `${JSON.stringify(redact(results), null, 2)}\n`)

  console.log('\n| agent | probe | warmup | resume | mcpServers | toolCall | revoke | verdict |')
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const result of results) {
    const probe = result.steps.probe?.reachable === true ? 'ok' : (result.steps.probe?.error ?? 'fail')
    const warmup = result.steps.warmup?.outcome?.kind ?? result.steps.warmup?.error ?? '-'
    const resume =
      result.steps.resume?.error === undefined
        ? 'ok'
        : (result.steps.resume?.error ?? result.steps.resume?.state ?? '-')
    const mcp = (result.steps.mcpServersAnnounced ?? []).length > 0 ? 'yes' : 'NO'
    const toolCall = `${result.steps.promptToolCall?.handlerCalls ?? '-'}/${result.steps.promptToolCall?.outcome?.kind ?? '-'}`
    const revoke = result.steps.revokeAndReprompt?.handlerCallsAfterRevoke ?? '-'
    console.log(
      `| ${result.agent} | ${probe} | ${warmup} | ${resume} | ${mcp} | ${toolCall} | ${revoke} | ${result.verdict} |`,
    )
  }
  console.log(`\nraw results: ${OUT_DIR}`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error)
  process.exit(1)
})
