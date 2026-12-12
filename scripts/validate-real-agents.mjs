#!/usr/bin/env node
/**
 * Real-agent validation for the Generic ACP Adapter (G2).
 *
 * Opt-in only — never part of `pnpm test`:
 *
 *   EAR_REAL_AGENTS=devin,opencode,agy \
 *   node --experimental-transform-types scripts/validate-real-agents.mjs
 *
 * For each selected harness the script probes it, creates a session in a
 * fresh temp dir, runs at most three short prompts (OK-check, a cancel test,
 * a post-resume OK-check), detaches + resumes, closes, and records event
 * types, stop reasons, negotiated capabilities and whether `mcpServers: []`
 * was sent. Raw per-agent JSON lands in the gitignored
 * `artifacts/real-agents/<date>/`; a summary table goes to stdout.
 *
 * Agents whose credentials are missing are recorded NOT VERIFIED / BLOCKED —
 * never faked.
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

const OK_PROMPT = 'Reply with exactly the word OK and do nothing else.'
const CANCEL_PROMPT = 'Count slowly from 1 to 30, one number per line.'
const PROMPT_TIMEOUT_MS = 90_000
const CANCEL_TIMEOUT_MS = 60_000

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

/** Deep-redact absolute paths out of any recorded fact before it hits disk. */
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
    cancelGraceMs: 15_000,
  })

  const wireHasEmptyMcpServers = () =>
    transcript.some((entry) => {
      if (entry.direction !== 'out') return false
      const message = entry.message
      return (
        typeof message === 'object' &&
        message !== null &&
        typeof message.method === 'string' &&
        message.method.startsWith('session/') &&
        message.method !== 'session/prompt' &&
        message.method !== 'session/cancel' &&
        Array.isArray(message.params?.mcpServers) &&
        message.params.mcpServers.length === 0
      )
    })

  try {
    // 1. Probe
    const probe = await step('probe', () =>
      withTimeout(service.probeAgent(agentId), PROMPT_TIMEOUT_MS, 'probe'),
    )
    if (probe.error !== undefined || probe.reachable !== true) {
      result.verdict = probe.auth === 'required' ? 'BLOCKED (auth required)' : 'NOT VERIFIED'
      result.finishedAt = new Date().toISOString()
      return result
    }

    // 2. createSession in a fresh temp dir
    const cwd = mkdtempSync(join(tmpdir(), `ear-validate-${name}-`))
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
    let permissionCount = 0
    session.subscribe((envelope) => {
      events.push(envelope)
      const event = envelope.event
      if (event.type === 'permission.requested') {
        permissionCount += 1
        const allow =
          event.request.options.find((option) => option.kind.startsWith('allow')) ?? event.request.options[0]
        if (allow !== undefined) {
          session.respondToPermission(event.request.id, {
            kind: 'selected',
            optionId: allow.optionId,
          })
        }
      }
    })
    const binding = await service.getBinding(session.id)
    result.steps.session = {
      state: session.snapshot().state,
      externalSessionId: session.snapshot().binding.externalSessionId ?? null,
      capabilities: session.capabilities(),
      configOptions: session.configOptions().map((option) => option.id),
    }
    result.steps.binding = {
      externalSessionId: binding?.externalSessionId ?? null,
      resumeStrategy: binding?.resumeStrategy ?? null,
      status: binding?.status ?? null,
      cwd: '<TMP>',
    }
    result.steps.mcpServersEmpty = wireHasEmptyMcpServers()

    // Optional: pin the session model before prompting (e.g. when the agent's
    // default model has no provider credentials). Generic across agents —
    // agents without a 'model' config option record a skip.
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

    // 3. Prompt 1: OK check
    await step('promptOk', async () => {
      await session.submit([{ type: 'text', text: OK_PROMPT }])
      await withTimeout(session.whenIdle(), PROMPT_TIMEOUT_MS, 'promptOk')
      return { outcome: lastTurnOutcome(events), eventTypes: eventTypes(events) }
    })

    // 4. Prompt 2: cancel test
    await step('cancel', async () => {
      const before = events.length
      const submit = session.submit([{ type: 'text', text: CANCEL_PROMPT }])
      await submit
      // Wait for the turn to actually start, then cancel.
      const deadline = Date.now() + 30_000
      while (
        !events.slice(before).some((envelope) => envelope.event.type === 'turn.started') &&
        Date.now() < deadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      await session.cancel()
      await withTimeout(session.whenIdle(), CANCEL_TIMEOUT_MS, 'cancel')
      return { outcome: lastTurnOutcome(events), eventTypes: eventTypes(events) }
    })

    // 5. Detach + resume + prompt 3
    await step('resume', async () => {
      await session.detach()
      const resumed = await withTimeout(service.resumeSession(session.id), PROMPT_TIMEOUT_MS, 'resumeSession')
      const binding = await service.getBinding(session.id)
      await resumed.submit([{ type: 'text', text: OK_PROMPT }])
      await withTimeout(resumed.whenIdle(), PROMPT_TIMEOUT_MS, 'resumePrompt')
      return {
        strategy: binding?.resumeStrategy ?? null,
        outcome: lastTurnOutcome(events),
        state: resumed.snapshot().state,
      }
    })

    await step('close', async () => {
      const handle = service.getSession(session.id)
      await handle?.close()
      return { state: handle?.snapshot().state ?? 'gone' }
    })

    result.permissionRequests = permissionCount
    result.eventTypes = eventTypes(events)
    result.promptsSent = 3
    const okOutcome = result.steps.promptOk?.outcome?.kind
    const cancelOutcome = result.steps.cancel?.outcome?.kind
    const resumeOk = result.steps.resume?.outcome?.kind === 'completed'
    const sessionCreated = created?.error === undefined
    if (okOutcome === 'completed' && resumeOk) {
      result.verdict = cancelOutcome === 'cancelled' ? 'VERIFIED' : 'PARTIALLY VERIFIED (cancel)'
    } else if (okOutcome === 'completed' || sessionCreated) {
      result.verdict = 'PARTIALLY VERIFIED'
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
    console.error(`[validate] ${name}: starting`)
    const result = await validateAgent(name, spec)
    results.push(result)
    writeFileSync(join(OUT_DIR, `${name}.json`), `${JSON.stringify(redact(result), null, 2)}\n`)
    console.error(`[validate] ${name}: ${result.verdict}`)
  }
  writeFileSync(join(OUT_DIR, 'summary.json'), `${JSON.stringify(redact(results), null, 2)}\n`)

  console.log('\n| agent | cli | probe | prompt | cancel | resume | mcpServers[] | verdict |')
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- |')
  for (const result of results) {
    const probe = result.steps.probe?.reachable === true ? 'ok' : (result.steps.probe?.error ?? 'fail')
    const prompt = result.steps.promptOk?.outcome?.kind ?? '-'
    const cancel = result.steps.cancel?.outcome?.kind ?? '-'
    const resume =
      result.steps.resume?.outcome?.kind === 'completed'
        ? `ok(${result.steps.resume.strategy ?? '?'})`
        : (result.steps.resume?.error ?? result.steps.resume?.outcome?.kind ?? '-')
    console.log(
      `| ${result.agent} | ${result.cliVersion ?? '?'} | ${probe} | ${prompt} | ${cancel} | ${resume} | ${result.steps.mcpServersEmpty === true ? 'yes' : 'NO'} | ${result.verdict} |`,
    )
  }
  console.log(`\nraw results: ${OUT_DIR}`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error)
  process.exit(1)
})
