/**
 * Fixture tool contributor for the G4 real-host lane.
 *
 * A plain cordis plugin (no build step): the patch row mounts this package,
 * `inject` waits for the `externalAgentRuntime` service provided by
 * `dsh-ear`, and `apply` registers two
 * contributed tools — `echo` and `add` — under contributor id
 * `fixture.tools`. Registration alone injects nothing: a tool reaches a
 * harness only after a session attaches and grants it (driven by the spec).
 *
 * The plugin also provides `earFixtureTools` so the spec can read the
 * registrations (toolIds for attach) and the in-process `calls` log — the
 * handler executes inside the host, so this array is the execution evidence.
 *
 * Plugin unload disposes the contributor, which revokes every grant and
 * detaches every attachment the contributor made (the ToolContributor
 * facade's `dispose()` is the "plugin unload" semantic).
 */

export const name = 'ear-fixture-tool-contributor'

const ECHO_SCHEMA = {
  type: 'object',
  required: ['value'],
  properties: { value: { type: 'string' } },
  additionalProperties: false,
}

const ADD_SCHEMA = {
  type: 'object',
  required: ['a', 'b'],
  properties: { a: { type: 'number' }, b: { type: 'number' } },
  additionalProperties: false,
}

const text = (value) => ({ content: [{ type: 'text', text: value }] })

export function apply(ctx) {
  const runtime = ctx.externalAgentRuntime
  const contributor = runtime.tools.contributor('fixture.tools')
  const calls = []

  const registrations = {
    echo: contributor.register(
      {
        name: 'echo',
        description: 'Echoes the value argument back to the caller',
        inputSchema: ECHO_SCHEMA,
      },
      async (args) => {
        calls.push({ tool: 'echo', args })
        return text(`echo:${String(args.value)}`)
      },
    ),
    add: contributor.register(
      {
        name: 'add',
        description: 'Adds two numbers',
        inputSchema: ADD_SCHEMA,
      },
      async (args) => {
        calls.push({ tool: 'add', args })
        return text(`sum:${Number(args.a) + Number(args.b)}`)
      },
    ),
  }

  ctx.provide('earFixtureTools', {
    contributorId: 'fixture.tools',
    registrations,
    calls,
  })

  ctx.effect(
    async () => async () => {
      await contributor.dispose()
    },
    'ear-fixture-tool-contributor dispose',
  )
}
