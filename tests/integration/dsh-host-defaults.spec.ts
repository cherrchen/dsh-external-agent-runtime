/** Boot exactly what a local plugin install provides, without a config overlay. */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { bootWebHost, dshRuntimeLib, prepareScratchHome, service } from './support/host.ts'

it('activates with zero agents on first install and restart without a patch', async () => {
  process.env.DSH_TELEMETRY_DISABLED = '1'
  const lib = await dshRuntimeLib()
  const home = await prepareScratchHome(`defaults-${process.pid}`)
  const workdir = join(home, 'work')
  mkdirSync(workdir, { recursive: true })
  expect(await lib.installPluginProfile('web', home)).toBe(0)

  for (const phase of ['first boot', 'restart']) {
    const { ctx, shutdown } = await bootWebHost({ home, workdir })
    try {
      expect(service(ctx, 'externalAgentRuntime'), phase).toBeDefined()
      expect(service(ctx, 'externalAgentDsh'), phase).toBeDefined()
      const remote = service<{ listAgents(request: object, signal: AbortSignal): unknown }>(
        ctx,
        'externalAgentRuntimeRemote',
      )
      expect(await remote.listAgents({}, AbortSignal.timeout(10_000)), phase).toEqual([])
    } finally {
      await shutdown.shutdown(0)
    }
  }
}, 180_000)
