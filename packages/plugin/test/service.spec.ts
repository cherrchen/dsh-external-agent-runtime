/**
 * Unit tests for the composition root (`src/service.ts`): cordis config
 * schema, the `inject` declaration, and `apply()` wiring — runtime service
 * provided as `externalAgentRuntime`, the DSH integration and Remote
 * services mounted as plugin rows, and ordered teardown.
 */

import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { brandId } from '@dsh-ear/contracts'
import type { AgentDefinition, AgentDefinitionId } from '@dsh-ear/contracts'
import { Config, apply, inject } from '../src/service.ts'
import { DshIntegrationService, ExternalAgentRuntimeRemoteService } from '@dsh-ear/adapter-dsh'

// ---------------------------------------------------------------------------
// Minimal cordis context: enough for apply() — effect tracking, provide,
// plugin recording, logger, and a storageDomain stub for openBindingStore.
// ---------------------------------------------------------------------------

interface FakeFiber {
  readonly ctx: Context
  dispose(): Promise<void>
  readonly disposed: { count: number }
  then?(onFulfilled: (value: unknown) => unknown, onRejected: (reason: unknown) => unknown): Promise<unknown>
}

interface FakePluginContextOptions {
  /** Make the n-th `ctx.plugin` fiber reject when awaited (1-based mount order). */
  readonly failPluginAt?: number
  /** Make every fiber `dispose()` and the domain `close()` reject. */
  readonly rejectTeardown?: boolean
}

function createFakePluginContext(options: FakePluginContextOptions = {}) {
  const plugins: { plugin: unknown; config: unknown; fiber: FakeFiber }[] = []
  const provided = new Map<string, unknown>()
  const effects: (() => unknown)[] = []
  const pending: Promise<unknown>[] = []
  const order: string[] = []
  const domainClosed = { count: 0 }
  const table = new Map<unknown, unknown>()
  const fakeDomain = {
    table: () => ({
      get: (key: unknown) => table.get(key),
      put: async (key: unknown, value: unknown) => {
        table.set(key, value)
      },
      entries: () => table.entries(),
    }),
    async close() {
      domainClosed.count += 1
      order.push('domain')
      if (options.rejectTeardown) throw new Error('domain close failed')
    },
  }
  const ctx = {
    logger: (scope = '') => ({
      scope,
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
    }),
    on: () => () => {},
    provide(name: string, value: unknown) {
      provided.set(name, value)
      ;(ctx as unknown as Record<string, unknown>)[name] = value
      return () => provided.delete(name)
    },
    reflect: {
      provide(name: string, value: unknown) {
        provided.set(name, value)
        ;(ctx as unknown as Record<string, unknown>)[name] = value
        return () => provided.delete(name)
      },
    },
    plugin(plugin: unknown, config?: unknown) {
      const index = plugins.length + 1
      const disposed = { count: 0 }
      const mountError = options.failPluginAt === index ? new Error('plugin mount failed') : undefined
      const fiber: FakeFiber = {
        ctx: ctx as unknown as Context,
        disposed,
        ...(mountError === undefined
          ? {}
          : {
              then(onFulfilled: (value: unknown) => unknown, onRejected: (reason: unknown) => unknown) {
                return Promise.reject(mountError).then(onFulfilled, onRejected)
              },
            }),
        async dispose() {
          disposed.count += 1
          order.push(`plugin:${index}`)
          if (options.rejectTeardown) throw new Error('fiber dispose failed')
        },
      }
      plugins.push({ plugin, config, fiber })
      return fiber
    },
    effect(execute: () => unknown) {
      const result = execute()
      const track = async () => {
        const disposer = await result
        if (typeof disposer === 'function') effects.push(disposer as () => unknown)
        return disposer
      }
      pending.push(track())
      return { dispose: track }
    },
    storageDomain: {
      async open() {
        return fakeDomain
      },
    },
  }
  return {
    ctx: ctx as unknown as Context,
    plugins,
    provided,
    effects,
    pending,
    order,
    domainClosed,
    table,
  }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

describe('service Config schema', () => {
  it('defaults only an omitted row config to an empty object', () => {
    expect(Config.parse(undefined)).toEqual({})
    expect(() => Config.parse(null)).toThrow()
    expect(() => Config.parse([])).toThrow()
  })

  it('accepts an empty config and a full agent entry', () => {
    expect(Config.parse({})).toEqual({})
    const parsed = Config.parse({
      agents: [
        {
          id: 'devin',
          displayName: 'Devin',
          command: 'devin',
          args: ['acp'],
          env: { FOO: 'bar' },
          flavor: 'codex',
          hostCapabilities: { fileSystem: true },
          runtimeOptions: { nested: { a: 1 } },
        },
      ],
    })
    expect(parsed.agents).toHaveLength(1)
    expect(parsed.agents?.[0]?.id).toBe('devin')
  })

  it('rejects unknown keys and missing required fields', () => {
    expect(() => Config.parse({ agents: [{ id: 'x' }] })).toThrow()
    expect(() => Config.parse({ bogus: true })).toThrow()
    expect(() => Config.parse({ agents: [{ id: 'x', command: 'c', extra: 1 }] })).toThrow()
    expect(() =>
      Config.parse({ agents: [{ id: 'x', command: 'c', hostCapabilities: { bogus: true } }] }),
    ).toThrow()
  })

  it('declares the compat gate and storage as required injections', () => {
    expect(inject).toEqual(['externalAgentRuntimeCompat', 'storageDomain'])
  })
})

describe('apply()', () => {
  it('provides the runtime service and mounts the integration and remote rows', async () => {
    const fake = createFakePluginContext()
    apply(fake.ctx, {
      agents: [
        {
          id: 'devin',
          command: 'devin',
          args: ['acp'],
          env: { TOKEN: 'x' },
          flavor: 'codex',
          runtimeOptions: { nested: { a: 1 } },
        },
        {
          id: 'agy',
          command: '/opt/agy',
          hostCapabilities: { fileSystem: true },
        },
        { id: 'kimi', command: 'kimi', hostCapabilities: { terminal: true } },
      ],
    })
    await settle()

    const runtime = fake.provided.get('externalAgentRuntime') as {
      listAgents(): readonly AgentDefinition[]
      dispose(): Promise<void>
    }
    expect(runtime).toBeDefined()
    expect(fake.ctx).toHaveProperty('externalAgentRuntime')

    const definitions = runtime.listAgents()
    expect(definitions.map((definition) => definition.id)).toEqual(['devin', 'agy', 'kimi'])
    // displayName defaults to id; launch/env/hostCapabilities map through.
    expect(definitions[1]?.displayName).toBe('agy')
    expect(definitions[0]?.launch).toEqual({
      command: 'devin',
      args: ['acp'],
      env: { TOKEN: 'x' },
    })
    expect(definitions[0]?.runtimeId).toBe('acp')
    expect(definitions[0]?.flavor).toBe('codex')
    expect(definitions[0]?.runtimeOptions).toEqual({ nested: { a: 1 } })
    expect(definitions[1]?.hostCapabilities).toEqual({ fileSystem: true })
    expect(definitions[2]?.hostCapabilities).toEqual({ terminal: true })

    expect(fake.plugins).toHaveLength(2)
    expect(fake.plugins[0]?.plugin).toBe(DshIntegrationService)
    expect(fake.plugins[1]?.plugin).toBe(ExternalAgentRuntimeRemoteService)
    const integrationConfig = fake.plugins[0]?.config as { runtime: unknown; bindings: { store: unknown } }
    expect(integrationConfig.runtime).toBe(runtime)
    expect(integrationConfig.bindings.store).toBeDefined()
  })

  it('rejects probeAgent for an agent id absent from the config', async () => {
    const fake = createFakePluginContext()
    apply(fake.ctx, { agents: [] })
    await settle()
    const runtime = fake.provided.get('externalAgentRuntime') as {
      probeAgent(id: unknown): Promise<unknown>
    }
    await expect(runtime.probeAgent(brandId<AgentDefinitionId>('missing'))).rejects.toThrow(
      'unknown agent definition',
    )
    await fake.effects.at(-1)?.()
  })

  it('mounts with no agents configured (agents absent, not just empty)', async () => {
    const fake = createFakePluginContext()
    apply(fake.ctx, {})
    await settle()
    const runtime = fake.provided.get('externalAgentRuntime') as {
      listAgents(): readonly AgentDefinition[]
    }
    expect(runtime.listAgents()).toEqual([])
    await fake.effects.at(-1)?.()
  })

  it('tears down in order: integration, remote, runtime, then the binding domain', async () => {
    const fake = createFakePluginContext()
    apply(fake.ctx, { agents: [] })
    await settle()
    const cleanup = fake.effects.at(-1)
    expect(cleanup).toBeDefined()
    await cleanup?.()

    for (const { fiber } of fake.plugins) {
      expect(fiber.disposed.count).toBe(1)
    }
    expect(fake.domainClosed.count).toBe(1)
    expect(fake.order).toEqual(['plugin:1', 'plugin:2', 'domain'])
  })

  it('disposes every mounted row and rethrows when a plugin fails to mount', async () => {
    const fake = createFakePluginContext({
      failPluginAt: 2,
      rejectTeardown: true,
    })
    apply(fake.ctx, { agents: [] })

    // The remote row's fiber rejects on await; the catch path must still run
    // every disposer (each individually allowed to fail) before rethrowing.
    await expect(fake.pending[0]).rejects.toThrow('plugin mount failed')

    for (const { fiber } of fake.plugins) {
      expect(fiber.disposed.count).toBe(1)
    }
    expect(fake.domainClosed.count).toBe(1)
    expect(fake.order).toEqual(['plugin:1', 'plugin:2', 'domain'])
  })
})
