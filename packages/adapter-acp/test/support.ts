/**
 * Shared fixtures for adapter-acp tests: a `createRuntimeService` over the
 * REAL `createAcpRuntime` driving the SDK fixture agent process, plus event
 * collection helpers.
 */

import { fileURLToPath } from 'node:url'
import { brandId } from '@dsh-ear/contracts'
import type {
  AgentDefinition,
  AgentDefinitionId,
  RuntimeEventEnvelope,
  RuntimeId,
  RuntimeSessionHandle,
  RuntimeSessionId,
} from '@dsh-ear/contracts'
import { createRuntimeService } from '@dsh-ear/core'
import type { RuntimeService } from '@dsh-ear/core'
import {
  InMemoryBindingStore,
  createTestHost,
  createTestSchemaValidator,
  staticAgents,
} from '@dsh-ear/testing'
import type { TestHost } from '@dsh-ear/testing'
import { createAcpRuntime } from '../src/index.ts'
import type { AcpRuntimeOptions } from '../src/index.ts'

export const FIXTURE_AGENT_PATH = fileURLToPath(new URL('./fixtures/fixture-agent.mjs', import.meta.url))

export interface WireMessage {
  readonly direction: 'in' | 'out'
  readonly message: unknown
}

export interface AcpFixtureOptions {
  readonly scenario?: string
  readonly runtime?: AcpRuntimeOptions
  readonly agentEnv?: Record<string, string>
  readonly agentPatch?: Partial<AgentDefinition>
  readonly cancelGraceMs?: number
}

export interface AcpFixture {
  readonly host: TestHost
  readonly bindings: InMemoryBindingStore
  readonly service: RuntimeService
  readonly agent: AgentDefinition
  readonly wire: WireMessage[]
}

export function makeAcpFixture(options: AcpFixtureOptions = {}): AcpFixture {
  const host = createTestHost()
  const bindings = new InMemoryBindingStore()
  const wire: WireMessage[] = []
  const runtime = createAcpRuntime({
    ...(options.runtime ?? {}),
    transcript: (direction, message) => {
      wire.push({ direction, message })
      options.runtime?.transcript?.(direction, message)
    },
  })
  const agent: AgentDefinition = {
    id: brandId<AgentDefinitionId>('agent-fixture'),
    displayName: 'Fixture Agent',
    runtimeId: brandId<RuntimeId>('acp'),
    launch: {
      command: process.execPath,
      args: [FIXTURE_AGENT_PATH],
      env: {
        FIXTURE_SCENARIO: options.scenario ?? 'basic',
        ...(options.agentEnv ?? {}),
      },
    },
    ...options.agentPatch,
  }
  const service = createRuntimeService({
    runtimes: [runtime],
    agents: staticAgents([agent]),
    bindings,
    host,
    schemaValidator: createTestSchemaValidator(),
    ...(options.cancelGraceMs === undefined ? {} : { cancelGraceMs: options.cancelGraceMs }),
  })
  return { host, bindings, service, agent, wire }
}

export function fixtureDefinition(
  scenario: string,
  patch: Partial<AgentDefinition> = {},
  env: Record<string, string> = {},
): AgentDefinition {
  return {
    id: brandId<AgentDefinitionId>('agent-fixture'),
    displayName: 'Fixture Agent',
    runtimeId: brandId<RuntimeId>('acp'),
    launch: {
      command: process.execPath,
      args: [FIXTURE_AGENT_PATH],
      env: { FIXTURE_SCENARIO: scenario, ...env },
    },
    ...patch,
  }
}

export function collectEvents(session: RuntimeSessionHandle): RuntimeEventEnvelope[] {
  const events: RuntimeEventEnvelope[] = []
  session.subscribe((envelope) => events.push(envelope))
  return events
}

export function eventTypes(events: readonly RuntimeEventEnvelope[]): string[] {
  return events.map((envelope) => envelope.event.type)
}

export async function waitFor(check: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error('waitFor timed out')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

export function sessionId(value: string): RuntimeSessionId {
  return brandId<RuntimeSessionId>(value)
}
