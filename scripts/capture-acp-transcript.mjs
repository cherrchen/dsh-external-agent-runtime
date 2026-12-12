#!/usr/bin/env node
/**
 * Capture one ACP wire transcript through the REAL adapter stack
 * (`createAcpRuntime` + `createRuntimeService`) and write it as JSONL for the
 * protocol-replay lane.
 *
 * Usage:
 *   node --experimental-transform-types scripts/capture-acp-transcript.mjs \
 *     --command <harness-command> [--arg <arg>]... [--env KEY=VALUE]... \
 *     [--set-config KEY=VALUE]... \
 *     --name <agent>-<scenario> [--prompt "..."] [--timeout-ms 120000]
 *
 * Output: tests/protocol-replay/fixtures/<name>.jsonl — one
 * `{"direction":"in"|"out","message":{...}}` per line, REDACTED. The script
 * refuses to write anything that fails the redaction self-check.
 *
 * Examples:
 *   # fixture agent (always available, no credentials needed)
 *   node --experimental-transform-types scripts/capture-acp-transcript.mjs \
 *     --command node --arg packages/adapter-acp/test/fixtures/fixture-agent.mjs \
 *     --env FIXTURE_SCENARIO=stream --name fixture-stream
 *   # a real harness
 *   node --experimental-transform-types scripts/capture-acp-transcript.mjs \
 *     --command devin --arg acp --name devin-basic
 */

import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT_DIR = join(ROOT, 'tests', 'protocol-replay', 'fixtures')

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const options = { args: [], env: {}, setConfig: [], timeoutMs: 120_000 }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--command') options.command = argv[++i]
    else if (arg === '--arg') options.args.push(argv[++i])
    else if (arg === '--env') {
      const pair = argv[++i]
      const eq = pair.indexOf('=')
      options.env[pair.slice(0, eq)] = pair.slice(eq + 1)
    } else if (arg === '--set-config') {
      const pair = argv[++i]
      const eq = pair.indexOf('=')
      if (eq <= 0) throw new Error(`--set-config expects KEY=VALUE, got: ${pair}`)
      options.setConfig.push([pair.slice(0, eq), pair.slice(eq + 1)])
    } else if (arg === '--name') options.name = argv[++i]
    else if (arg === '--prompt') options.prompt = argv[++i]
    else if (arg === '--timeout-ms') options.timeoutMs = Number(argv[++i])
    else throw new Error(`unknown argument: ${arg}`)
  }
  if (options.command === undefined) throw new Error('--command is required')
  if (options.name === undefined || !/^[a-z0-9][a-z0-9-]*$/.test(options.name)) {
    throw new Error('--name must be lowercase kebab-case')
  }
  return options
}

// ---------------------------------------------------------------------------
// Redaction — mandatory before anything touches disk or git.
// ---------------------------------------------------------------------------

const MAX_STRING = 2048
const MAX_ARRAY = 1000
const MAX_DEPTH = 12
const SENSITIVE_KEY = /token|secret|passw|api[-_]?key|authoriz|credential|session[-_]?key|cookie/i
const DROPPED_KEYS = new Set(['env', '_meta'])
const TOKEN_VALUE =
  /(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|gho_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|xox[baprs]-[A-Za-z0-9-]{8,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}|Bearer\s+[A-Za-z0-9._-]{8,})/g

function redactString(value, paths) {
  let out = value
  for (const [from, to] of paths) out = out.split(from).join(to)
  out = out.replace(TOKEN_VALUE, '<REDACTED>')
  if (out.length > MAX_STRING) out = `${out.slice(0, MAX_STRING)}…[+${value.length - MAX_STRING} chars]`
  return out
}

function redactValue(value, paths, depth = 0) {
  if (typeof value === 'string') return redactString(value, paths)
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value
  if (depth >= MAX_DEPTH) return '[depth-truncated]'
  if (Array.isArray(value)) {
    // Truncate silently: marker strings would corrupt typed arrays for replay.
    return value.slice(0, MAX_ARRAY).map((item) => redactValue(item, paths, depth + 1))
  }
  if (typeof value === 'object') {
    const out = {}
    for (const [key, item] of Object.entries(value)) {
      if (DROPPED_KEYS.has(key.toLowerCase()) || SENSITIVE_KEY.test(key)) continue
      out[key] = redactValue(item, paths, depth + 1)
    }
    return out
  }
  return String(value)
}

/** Paths/values that must never survive into a committed transcript. */
function sensitiveLiterals(sessionCwd) {
  return [
    [homedir(), '<HOME>'],
    [sessionCwd, '<CWD>'],
    [tmpdir(), '<TMP>'],
    [process.env.HOME ?? '', '<HOME>'],
  ].filter(([from]) => typeof from === 'string' && from.length > 1)
}

/** Fail loudly if anything sensitive survived redaction. */
function selfCheck(lines, sessionCwd) {
  const problems = []
  const haystack = lines.join('\n')
  for (const literal of [homedir(), sessionCwd, tmpdir()]) {
    if (literal !== undefined && literal.length > 1 && haystack.includes(literal)) {
      problems.push(`unredacted path: ${literal}`)
    }
  }
  for (const match of haystack.matchAll(/"((?:[^"\\]|\\.)*)"\s*:/g)) {
    const key = match[1]
    if (SENSITIVE_KEY.test(key) || DROPPED_KEYS.has(key.toLowerCase())) {
      problems.push(`sensitive key survived: ${key}`)
    }
  }
  if (TOKEN_VALUE.test(haystack)) problems.push('token-shaped value survived')
  TOKEN_VALUE.lastIndex = 0
  if (haystack.includes('"_meta"')) problems.push('"_meta" survived')
  if (problems.length > 0) {
    throw new Error(`redaction self-check FAILED, refusing to write transcript:\n- ${problems.join('\n- ')}`)
  }
}

// ---------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const { createAcpRuntime } = await import('../packages/adapter-acp/src/index.ts')
  const { createRuntimeService } = await import('../packages/core/src/index.ts')
  const testing = await import('../packages/testing/src/index.ts')
  const { brandId } = await import('../packages/contracts/src/index.ts')

  const sessionCwd = mkdtempSync(join(tmpdir(), 'ear-acp-capture-'))
  const transcript = []
  const runtime = createAcpRuntime({
    transcript: (direction, message) => transcript.push({ direction, message }),
    shutdownGraceMs: 1_000,
  })
  /** @type {import('@dsh-ear/contracts').AgentDefinition} */
  const agent = {
    id: /** @type {import('@dsh-ear/contracts').AgentDefinitionId} */ (brandId('agent-capture')),
    displayName: 'Capture Agent',
    runtimeId: /** @type {import('@dsh-ear/contracts').RuntimeId} */ (brandId('acp')),
    launch: { command: options.command, args: options.args, env: options.env },
  }
  const service = createRuntimeService({
    runtimes: [runtime],
    agents: testing.staticAgents([agent]),
    bindings: new testing.InMemoryBindingStore(),
    host: testing.createTestHost(),
    schemaValidator: testing.createTestSchemaValidator(),
  })

  const prompt = options.prompt ?? 'Reply with exactly the word OK and do nothing else.'
  let turnOutcome
  try {
    const session = await service.createSession({ agentId: agent.id, cwd: sessionCwd })
    // Answer permission requests with the first allow option so capture runs
    // unattended; the chosen outcome is part of the recorded transcript.
    session.subscribe((envelope) => {
      const event = envelope.event
      if (event.type !== 'permission.requested') return
      const allow =
        event.request.options.find((option) => option.kind.startsWith('allow')) ?? event.request.options[0]
      if (allow !== undefined) {
        session.respondToPermission(event.request.id, { kind: 'selected', optionId: allow.optionId })
      }
    })
    // Optional config pinning before the prompt (e.g. `--set-config
    // model=deepseek/deepseek-flash` when the agent's default model has no
    // provider credentials). Option lists can arrive via a follow-up
    // session/update, so poll briefly before deciding an id is unknown.
    for (const [key, value] of options.setConfig) {
      const deadline = Date.now() + 10_000
      while (!session.configOptions().some((option) => option.id === key) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      if (!session.configOptions().some((option) => option.id === key)) {
        console.error(`set-config ${key}: option not advertised — skipped`)
        continue
      }
      await session.setConfigOption(key, value)
      console.error(`set-config ${key} applied`)
    }

    let timeoutId
    const timeout = new Promise((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('capture timed out')), options.timeoutMs)
    })
    try {
      await Promise.race([
        session.submit([{ type: 'text', text: prompt }]).then(() => session.whenIdle()),
        timeout,
      ])
    } finally {
      clearTimeout(timeoutId)
    }
    turnOutcome = 'completed'
    await session.close()
  } catch (error) {
    turnOutcome = `error: ${error instanceof Error ? error.message : String(error)}`
    console.error(`capture ended early: ${turnOutcome}`)
  } finally {
    await service.dispose().catch(() => {})
  }

  const paths = sensitiveLiterals(sessionCwd)
  const lines = transcript.map((entry) =>
    JSON.stringify({ direction: entry.direction, message: redactValue(entry.message, paths) }),
  )
  selfCheck(lines, sessionCwd)

  mkdirSync(OUT_DIR, { recursive: true })
  const outFile = join(OUT_DIR, `${options.name}.jsonl`)
  writeFileSync(outFile, `${lines.join('\n')}\n`)
  console.log(
    `wrote ${outFile} (${lines.length} messages, turn: ${turnOutcome}, cwd ${sessionCwd} redacted to <CWD>)`,
  )
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error)
  process.exit(1)
})
