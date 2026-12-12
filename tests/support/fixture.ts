/**
 * Shared fixtures for the runtime-core contract tests: a fully-capable
 * capability set, a default agent definition, and a one-call service factory
 * over the testing doubles.
 */

import { SUPPORTED, brandId, unsupportedCapability } from '@dsh-ear/contracts'
import type {
  AgentCapabilities,
  AgentDefinition,
  AgentDefinitionId,
  Capability,
  ConfigOption,
  InputCapabilities,
  RuntimeEventEnvelope,
  RuntimeId,
  RuntimeSessionHandle,
  SessionCapabilities,
  ToolAuditRecord,
  ToolEndpointTransport,
  ToolInjectionMode,
} from '@dsh-ear/contracts'
import { createRuntimeService } from '@dsh-ear/core'
import type { RuntimeService, SchemaValidatorPort, ToolExposurePort } from '@dsh-ear/core'
import {
  InMemoryBindingStore,
  TestRuntime,
  TestToolExposure,
  createTestHost,
  createTestSchemaValidator,
  staticAgents,
} from '@dsh-ear/testing'
import type { TestHost, TestTurnHandler } from '@dsh-ear/testing'
import type { ResumeStrategy } from '@dsh-ear/contracts'

const NO = unsupportedCapability('not negotiated by the test runtime')

export interface CapsPatch {
  readonly session?: Partial<SessionCapabilities>
  readonly input?: Partial<Omit<InputCapabilities, 'text'>>
  readonly injection?: ToolInjectionMode
  readonly transports?: readonly ToolEndpointTransport[]
  readonly permissionRequests?: Capability
  readonly plans?: Capability
  readonly configuration?: Capability
}

/** A capability set with everything the core tests need enabled. */
export function makeCapabilities(patch: CapsPatch = {}): AgentCapabilities {
  return {
    session: {
      resume: SUPPORTED,
      load: SUPPORTED,
      fork: NO,
      list: NO,
      close: SUPPORTED,
      steering: SUPPORTED,
      cancel: SUPPORTED,
      ...patch.session,
    },
    input: {
      text: true,
      image: NO,
      audio: NO,
      embeddedResource: NO,
      resourceLink: NO,
      ...patch.input,
    },
    tools: {
      injection: patch.injection ?? 'none',
      transports: patch.transports ?? [],
    },
    permissionRequests: patch.permissionRequests ?? SUPPORTED,
    plans: patch.plans ?? NO,
    configuration: patch.configuration ?? SUPPORTED,
  }
}

export function testAgent(id = 'agent-test', runtimeId = 'test'): AgentDefinition {
  return {
    id: brandId<AgentDefinitionId>(id),
    displayName: 'Test Agent',
    runtimeId: brandId<RuntimeId>(runtimeId),
    launch: { command: 'test-agent', args: [] },
  }
}

export interface FixtureOptions {
  readonly capabilities?: AgentCapabilities
  readonly resumeStrategy?: ResumeStrategy
  readonly turnHandler?: TestTurnHandler
  /** Options the test runtime's native sessions advertise as `configOptions`. */
  readonly configOptions?: readonly ConfigOption[]
  /** Pass transports to enable a TestToolExposure port; omit for none. */
  readonly exposureTransports?: readonly ToolEndpointTransport[]
  /** A custom ToolExposurePort (e.g. the real MCP bridge); wins over exposureTransports. */
  readonly exposurePort?: ToolExposurePort
  readonly agents?: readonly AgentDefinition[]
  readonly runtimeId?: RuntimeId
  readonly cancelGraceMs?: number
  readonly defaultToolTimeoutMs?: number
  readonly onAudit?: (record: ToolAuditRecord) => void
  readonly schemaValidator?: SchemaValidatorPort
}

export interface Fixture {
  readonly host: TestHost
  readonly bindings: InMemoryBindingStore
  readonly runtime: TestRuntime
  readonly service: RuntimeService
  readonly agent: AgentDefinition
  readonly exposure: TestToolExposure | undefined
  readonly audits: ToolAuditRecord[]
}

export function makeFixture(options: FixtureOptions = {}): Fixture {
  const host = createTestHost()
  const bindings = new InMemoryBindingStore()
  const audits: ToolAuditRecord[] = []
  const agent = options.agents?.[0] ?? testAgent()
  const runtime = new TestRuntime({
    id: options.runtimeId ?? brandId<RuntimeId>('test'),
    ...(options.capabilities !== undefined ? { capabilities: options.capabilities } : {}),
    ...(options.resumeStrategy !== undefined ? { resumeStrategy: options.resumeStrategy } : {}),
    ...(options.turnHandler !== undefined ? { turnHandler: options.turnHandler } : {}),
    ...(options.configOptions !== undefined ? { configOptions: options.configOptions } : {}),
  })
  const exposure =
    options.exposurePort === undefined && options.exposureTransports !== undefined
      ? new TestToolExposure(options.exposureTransports)
      : undefined
  const port = options.exposurePort ?? exposure
  const service = createRuntimeService({
    runtimes: [runtime],
    agents: staticAgents(options.agents ?? [agent]),
    bindings,
    host,
    schemaValidator: options.schemaValidator ?? createTestSchemaValidator(),
    ...(port !== undefined ? { toolExposure: port } : {}),
    ...(options.cancelGraceMs !== undefined ? { cancelGraceMs: options.cancelGraceMs } : {}),
    ...(options.defaultToolTimeoutMs !== undefined
      ? { defaultToolTimeoutMs: options.defaultToolTimeoutMs }
      : {}),
    onAudit: (record) => {
      audits.push(record)
      options.onAudit?.(record)
    },
  })
  return { host, bindings, runtime, service, agent, exposure, audits }
}

export function collectEvents(session: RuntimeSessionHandle): RuntimeEventEnvelope[] {
  const events: RuntimeEventEnvelope[] = []
  session.subscribe((envelope) => events.push(envelope))
  return events
}

export function eventTypes(events: readonly RuntimeEventEnvelope[]): string[] {
  return events.map((envelope) => envelope.event.type)
}

export async function waitFor(check: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error('waitFor timed out')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

export function textInput(text: string) {
  return [{ type: 'text' as const, text }]
}
