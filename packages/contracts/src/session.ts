/**
 * Session lifecycle, runtime binding and turn vocabulary.
 *
 * A runtime session is the framework's handle on exactly one native session
 * of one external harness. Its {@link RuntimeBinding} is the durable identity
 * that lets the framework re-attach to that same native session later; it is
 * never re-created by replaying host history into a new harness session.
 *
 * @module @dsh-ear/contracts/session
 */

import type { AgentCapabilities } from './capabilities.ts'
import type { InputContent } from './content.ts'
import type { RuntimeFailure } from './errors.ts'
import type {
  AgentDefinitionId,
  ExternalSessionId,
  InputId,
  RuntimeId,
  RuntimeSessionId,
  TurnId,
} from './ids.ts'

/**
 * Live lifecycle state of one runtime session.
 *
 * - `starting`: the runtime connection or native session is being created/re-attached.
 * - `idle`: attached; no turn is running.
 * - `running`: a turn is running.
 * - `detached`: the runtime connection is gone but the binding is intact; the
 *   next operation re-attaches through the native resume path.
 * - `closing` / `closed`: explicit close in progress / done; terminal.
 * - `failed`: the session can no longer be served (e.g. native resume
 *   unavailable); terminal and fail-closed.
 */
export type SessionState = 'starting' | 'idle' | 'running' | 'detached' | 'closing' | 'closed' | 'failed'

/** How a persisted binding re-attaches to its native session. */
export type ResumeStrategy =
  /** Re-attach without history replay (ACP `session/resume`). */
  | 'resume'
  /** Re-attach with harness-side history replay (ACP `session/load`); replayed events are marked `replay`. */
  | 'load'
  /** The harness cannot re-attach; a cold binding fails closed. */
  | 'none'

/** Optional link from a runtime session to the host session it serves. */
export interface HostSessionLink {
  /** Host kind, e.g. `dsh`. */
  readonly kind: string
  /** Host-owned session reference. */
  readonly ref: string
}

/** The durable identity of one runtime session. */
export interface RuntimeBinding {
  readonly sessionId: RuntimeSessionId
  readonly runtimeId: RuntimeId
  readonly agentDefinitionId: AgentDefinitionId
  /** Absent only while the native session is still being created. */
  readonly externalSessionId?: ExternalSessionId
  /** Absolute working directory the native session was created in. */
  readonly cwd: string
  readonly resumeStrategy: ResumeStrategy
  readonly host?: HostSessionLink
  /** `active`: may be re-attached; `closed`: explicitly closed; `unrecoverable`: fail-closed forever. */
  readonly status: 'active' | 'closed' | 'unrecoverable'
  /** Epoch milliseconds. */
  readonly createdAt: number
  readonly updatedAt: number
  /** Monotonic binding revision; each persisted change increments it. */
  readonly revision: number
}

/** How a submitted input is delivered relative to a running turn. */
export type DeliveryMode =
  /** Queue behind the running turn; starts its own turn. */
  | 'queue'
  /** Deliver into the running turn; refused with `UNSUPPORTED` when steering is not supported. */
  | 'steer'

/** One admitted input item. */
export interface InputItem {
  readonly id: InputId
  readonly content: readonly InputContent[]
}

/** Why a turn ended. */
export type TurnOutcome =
  | { readonly kind: 'completed' }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'refused'; readonly reason?: string }
  | { readonly kind: 'max-tokens' }
  | { readonly kind: 'max-turn-requests' }
  | { readonly kind: 'failed'; readonly failure: RuntimeFailure }

/** Read-only snapshot of one runtime session. */
export interface RuntimeSessionSnapshot {
  readonly binding: RuntimeBinding
  readonly state: SessionState
  /** Capabilities negotiated by the current connection; absent while not attached. */
  readonly capabilities?: AgentCapabilities
  readonly activeTurnId?: TurnId
  /** Inputs admitted but not yet started, in delivery order. */
  readonly queued: readonly InputItem[]
  /** Present when `state` is `failed` or the last operation failed. */
  readonly failure?: RuntimeFailure
}
