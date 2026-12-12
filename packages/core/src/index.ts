/**
 * The protocol-agnostic runtime core: domain model, application services and
 * driven ports. Depends only on `@dsh-ear/contracts`.
 *
 * @module @dsh-ear/core
 */

export { createRuntimeService } from './application/runtime-service.ts'
export type { RuntimeService, RuntimeServiceOptions } from './application/runtime-service.ts'
export type * from './ports/index.ts'
