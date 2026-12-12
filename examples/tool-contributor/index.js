/**
 * Example tool contributor for external agent sessions.
 *
 * A plain cordis plugin (no build step), installable next to
 * `dsh-ear`. The patch row injects the
 * `externalAgentRuntime` service; `apply` obtains a contributor facade and
 * registers two tools — `echo` and `host_uptime`.
 *
 * Registration alone injects NOTHING into any harness. A tool reaches a
 * session only after BOTH:
 *   1. `contributor.attach(sessionId, toolId)`  — inject the definition, and
 *   2. `contributor.grant(sessionId, toolId)`   — authorize executions.
 * This plugin exposes `exampleContributor.attachAndGrant(sessionId)` so a
 * host (or another plugin driving session selection) can perform both steps
 * for the sessions it chooses. Which sessions get tools is the consumer's
 * policy — this example attaches nothing by itself.
 *
 * The plugin also provides the `exampleContributor` service so tests and
 * sibling plugins can read registrations, the in-process `calls` log (the
 * handler runs inside the host — this array is the execution evidence), and
 * drive attach/grant/revoke.
 *
 * Plugin unload runs the `ctx.effect` cleanup: `contributor.dispose()`
 * revokes every grant, detaches every attachment, and unregisters every
 * tool — even a harness that cached the old definition gets `UNAUTHORIZED`
 * on its next call.
 */

export const name = 'dsh-ear-example-tool-contributor'

const ECHO_SCHEMA = {
  type: 'object',
  required: ['value'],
  properties: { value: { type: 'string' } },
  additionalProperties: false,
}

const text = (value) => ({ content: [{ type: 'text', text: value }] })

export function apply(ctx) {
  const runtime = ctx.externalAgentRuntime
  const contributor = runtime.tools.contributor('example.tools')
  const calls = []

  const registrations = {
    echo: contributor.register(
      {
        name: 'echo',
        description: 'Echoes the value argument back to the caller',
        inputSchema: ECHO_SCHEMA,
      },
      async (args, exec) => {
        calls.push({ tool: 'echo', args, sessionId: exec.sessionId })
        return text(`echo:${String(args.value)}`)
      },
    ),
    host_uptime: contributor.register(
      {
        name: 'host_uptime',
        description: 'Returns the DSH host process uptime in seconds',
        inputSchema: { type: 'object', additionalProperties: false },
      },
      async (_args, exec) => {
        calls.push({ tool: 'host_uptime', sessionId: exec.sessionId })
        return text(`uptime:${Math.round(process.uptime())}s`)
      },
    ),
  }

  /** Attach every registered tool to one session and grant execution. */
  async function attachAndGrant(sessionId, grantOptions) {
    const exposures = {}
    for (const [key, registration] of Object.entries(registrations)) {
      exposures[key] = await contributor.attach(sessionId, registration.toolId)
    }
    const grants = {}
    for (const [key, registration] of Object.entries(registrations)) {
      grants[key] = contributor.grant(sessionId, registration.toolId, grantOptions)
    }
    return { exposures, grants }
  }

  ctx.provide('exampleContributor', {
    contributorId: 'example.tools',
    registrations,
    calls,
    attachAndGrant,
    contributor,
  })

  ctx.effect(
    async () => async () => {
      await contributor.dispose()
    },
    'dsh-ear-example-tool-contributor dispose',
  )
}
