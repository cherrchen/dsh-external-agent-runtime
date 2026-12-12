/**
 * Pure session-state helpers: which states accept input, which are terminal,
 * and whether a live runtime connection backs the session. No I/O lives here.
 *
 * @module @dsh-ear/core/domain/session-state
 */

import type { SessionState } from '@dsh-ear/contracts'

/** States after which the session can never serve another operation. */
const TERMINAL_STATES: ReadonlySet<SessionState> = new Set(['closing', 'closed', 'failed'])

/** States in which a native session is attached and usable. */
const ATTACHED_STATES: ReadonlySet<SessionState> = new Set(['idle', 'running'])

/**
 * Whether the state is terminal (`closing`, `closed`, `failed`).
 * @param state - the state to judge.
 */
export function isTerminalState(state: SessionState): boolean {
  return TERMINAL_STATES.has(state)
}

/**
 * Whether a native session is attached in this state (`idle` or `running`).
 * @param state - the state to judge.
 */
export function isAttachedState(state: SessionState): boolean {
  return ATTACHED_STATES.has(state)
}

/**
 * Whether `submit` may admit input in this state. Terminal states refuse with
 * `INVALID_STATE`; every other state admits (detached inputs queue until the
 * next attach drains them).
 * @param state - the state to judge.
 */
export function canSubmitIn(state: SessionState): boolean {
  return !isTerminalState(state)
}
