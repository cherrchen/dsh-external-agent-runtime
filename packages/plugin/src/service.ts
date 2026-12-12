/**
 * `dsh-ear-service`: the plugin's composition root.
 *
 * This row wires the whole integration together:
 *
 * ```text
 * cordis config (agents[]) ─▶ AgentDefinitionSource
 * ctx.storageDomain ───────▶ openBindingStore ──▶ BindingStore (optimistic revision)
 * createAcpRuntime() ──────▶ AgentRuntimePort ('acp')
 * createRuntimeService ────▶ ctx.externalAgentRuntime (RuntimeService)
 * DshIntegrationService ───▶ external sessions as native DSH agents (ADR-0004)
 * ExternalAgentRuntimeRemoteService ─▶ the `externalAgentRuntime` Remote namespace
 * ```
 *
 * It injects `externalAgentRuntimeCompat` and `storageDomain`, so on a refused
 * installation — or a composition with no durable storage — the row simply does
 * not start and the bundle degrades to "plugin not installed".
 *
 * @module dsh-ear/service
 */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { brandId } from '@dsh-ear/contracts'
import type {
  AgentDefinition,
  AgentDefinitionId,
  HostCapabilityOptIn,
  JsonObject,
  RuntimeId,
} from '@dsh-ear/contracts'
import { createRuntimeService } from '@dsh-ear/core'
import type { AgentDefinitionSource, HostServices, Logger } from '@dsh-ear/core'
import { createAcpRuntime } from '@dsh-ear/adapter-acp'
import { createMcpToolExposure } from '@dsh-ear/tool-bridge-mcp'
import {
  DshIntegrationService,
  ExternalAgentRuntimeRemoteService,
  openBindingStore,
} from '@dsh-ear/adapter-dsh'
import { createSchemaValidator } from './schema-validator.ts'

/** Host capabilities one agent definition may opt in to (AD-05, default off). */
const hostCapabilitiesSchema = z
  .object({
    fileSystem: z.boolean().optional(),
    terminal: z.boolean().optional(),
  })
  .strict()

/** One configured external agent (a launch spec plus protocol selection). */
const agentDefinitionSchema = z
  .object({
    /** Stable id other config and bindings refer to. */
    id: z.string().min(1),
    /** Display name; defaults to `id`. */
    displayName: z.string().min(1).optional(),
    /** Executable name or absolute path of the harness. */
    command: z.string().min(1),
    args: z.array(z.string()).optional(),
    /**
     * Environment variables ADDED to the inherited environment. Values are
     * user configuration and may be sensitive: they are never logged.
     */
    env: z.record(z.string(), z.string()).optional(),
    /** Optional runtime compatibility flavor (e.g. `codex`, `claude-code`). */
    flavor: z.string().min(1).optional(),
    hostCapabilities: hostCapabilitiesSchema.optional(),
    /** Runtime-specific options interpreted only by the selected runtime. */
    runtimeOptions: z.record(z.string(), z.unknown()).optional(),
  })
  .strict()

/** The service row's cordis config. */
export const Config = z
  .object({
    agents: z.array(agentDefinitionSchema).optional(),
  })
  .strict()
  .default({})

/** Parsed service config. */
export type ServiceConfig = z.infer<typeof Config>

/** This row needs the compat verdict and durable storage to exist at all. */
export const inject = ['externalAgentRuntimeCompat', 'storageDomain']

/**
 * Mount the composition: runtime service, DSH integration, Remote namespace.
 * @param ctx - the row's context.
 * @param config - the row's validated config.
 */
export function apply(ctx: Context, config: ServiceConfig): void {
  const definitions = (config.agents ?? []).map(toAgentDefinition)
  const agentSource: AgentDefinitionSource = {
    list: () => definitions,
    get: (id) => definitions.find((definition) => definition.id === id),
  }
  const host = createHostServices(ctx)

  ctx.effect(async () => {
    const bindings = await openBindingStore(ctx)
    const runtime = createRuntimeService({
      runtimes: [createAcpRuntime()],
      agents: agentSource,
      bindings: bindings.store,
      host,
      schemaValidator: createSchemaValidator(),
      // The MCP bridge publishes session-scoped tool endpoints; with zero
      // attached tools the core never calls open(), so nothing is injected.
      toolExposure: createMcpToolExposure(),
    })
    ctx.provide('externalAgentRuntime', runtime)
    const integration = ctx.plugin(DshIntegrationService, { runtime, bindings })
    const remote = ctx.plugin(ExternalAgentRuntimeRemoteService)
    try {
      // Settling here means the eager lazy re-registration pass has at
      // least been scheduled; per-binding failures are isolated inside it.
      await integration
      await remote
    } catch (error: unknown) {
      await integration.dispose().catch(() => {})
      await remote.dispose().catch(() => {})
      await runtime.dispose().catch(() => {})
      await bindings.close().catch(() => {})
      throw error
    }
    return async () => {
      // Ordered teardown: the integration detaches every live external
      // agent first, then the runtime releases what remains, and only then
      // does the durable store close.
      await integration.dispose()
      await remote.dispose()
      await runtime.dispose()
      await bindings.close()
    }
  }, 'externalAgentRuntime composition')
}

/** Map one config entry onto the contract's {@link AgentDefinition}. */
function toAgentDefinition(entry: z.infer<typeof agentDefinitionSchema>): AgentDefinition {
  const hostCapabilities = toHostCapabilities(entry.hostCapabilities)
  return {
    id: brandId<AgentDefinitionId>(entry.id),
    displayName: entry.displayName ?? entry.id,
    runtimeId: brandId<RuntimeId>('acp'),
    launch: {
      command: entry.command,
      args: entry.args ?? [],
      ...(entry.env !== undefined ? { env: entry.env } : {}),
    },
    ...(entry.flavor !== undefined ? { flavor: entry.flavor } : {}),
    ...(hostCapabilities !== undefined ? { hostCapabilities } : {}),
    ...(entry.runtimeOptions !== undefined
      ? { runtimeOptions: entry.runtimeOptions as unknown as JsonObject }
      : {}),
  }
}

/** Copy only the capability flags actually set (exactOptionalPropertyTypes). */
function toHostCapabilities(
  value: z.infer<typeof hostCapabilitiesSchema> | undefined,
): HostCapabilityOptIn | undefined {
  if (value === undefined) return undefined
  return {
    ...(value.fileSystem !== undefined ? { fileSystem: value.fileSystem } : {}),
    ...(value.terminal !== undefined ? { terminal: value.terminal } : {}),
  }
}

/** Adapt the cordis logger onto the core's structured {@link Logger} port. */
function createHostServices(ctx: Context): HostServices {
  const log = ctx.logger('external-agent-runtime')
  const logger: Logger = {
    debug: (message, fields) => log.debug(formatMessage(message, fields)),
    info: (message, fields) => log.info(formatMessage(message, fields)),
    warn: (message, fields) => log.warn(formatMessage(message, fields)),
    error: (message, fields) => log.error(formatMessage(message, fields)),
  }
  return {
    clock: { now: () => Date.now() },
    ids: { mint: (prefix) => `${prefix}-${randomUUID()}` },
    logger,
  }
}

/** Render one structured log line; fields are JSON so secrets stay out of prose. */
function formatMessage(message: string, fields?: Readonly<Record<string, unknown>>): string {
  return fields === undefined ? message : `${message} ${JSON.stringify(fields)}`
}
