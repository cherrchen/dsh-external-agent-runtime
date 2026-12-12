/**
 * Test doubles for the DSH External Agent Runtime Framework: deterministic
 * host services, in-memory persistence, a scripted runtime adapter, a tool
 * exposure double and a minimal schema validator. Never a production backend.
 *
 * @module @dsh-ear/testing
 */

export { createTestHost, type TestHost, type LogEntry } from './test-host.ts'
export { InMemoryBindingStore, testSessionId } from './test-bindings.ts'
export { staticAgents } from './test-agents.ts'
export {
  TestRuntime,
  TestConnection,
  TestNativeSession,
  type TestRuntimeOptions,
  type TestTurnHandler,
} from './test-runtime.ts'
export {
  TestToolExposure,
  TestExposureHandle,
  type ExposureOpenRecord,
  type ExposureInvocationRecord,
} from './test-tool-exposure.ts'
export { createTestSchemaValidator } from './test-schema-validator.ts'
