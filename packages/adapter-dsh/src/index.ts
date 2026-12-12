/**
 * `@dsh-ear/adapter-dsh` — the DSH-side integration adapter (ADR-0004).
 *
 * Public surface: the cordis services the composition root mounts
 * ({@link DshIntegrationService}, {@link ExternalAgentRuntimeRemoteService}),
 * the shared binding store opener, and the inbox projection definition.
 * Everything else is module-private by design — the `appendPluginRecord`
 * call lives in exactly one file (ADR-0007).
 *
 * @module @dsh-ear/adapter-dsh
 */

export { DshIntegrationService } from './service.ts'
export type { DshIntegrationConfig } from './service.ts'
export { ExternalAgentRuntimeRemoteService } from './remote.ts'
export { openBindingStore } from './persistence/binding-store.ts'
export type { OpenedBindingStore } from './persistence/binding-store.ts'
export { inboxProjectionDefinition, inboxProjectionSchema, ExternalInbox } from './agent/inbox.ts'
export {
  createExternalSession,
  resumeExternalSession,
  mintExternalSessionId,
  EXTERNAL_SESSION_AGENT_PRESET,
} from './lifecycle/transactions.ts'
export type { LifecycleDeps, LiveExternalAgent } from './lifecycle/transactions.ts'
export { installCreationVeto } from './lifecycle/veto.ts'
export { SessionRecordWriter, DELTA_FLUSH_MS } from './persistence/plugin-records.ts'
export type {
  ExternalAgentRecord,
  ExternalCapabilitiesRecord,
  ExternalBindingRecord,
} from './persistence/plugin-records.ts'
export {
  externalAgentRuntimeProjectionDefinition,
  externalAgentRuntimeProjectionSchema,
} from './projection/external-runtime.ts'
export { ExternalAgent } from './agent/external-agent.ts'
export type { ExternalAgentDeps } from './agent/external-agent.ts'
export { createExternalModel, EXTERNAL_MODEL_PROVIDER } from './agent/model.ts'
export { userMessageToInput } from './agent/content.ts'
export { turnEndReasonFor, cancelCauseFor } from './agent/outcomes.ts'
