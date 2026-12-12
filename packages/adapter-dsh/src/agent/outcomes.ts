/**
 * Mapping between the runtime's {@link TurnOutcome} vocabulary and the DSH
 * `turn/end` reason union, plus cancel-cause translation. The precise
 * runtime outcome is always preserved verbatim in the `plugin:…/turn`
 * record; the native reason is the closest honest fit.
 */

import type { TurnEndReason, TurnEndCancelCause } from '@deepseek-ai/dsh-session'
import type { AgentCancelCause } from '@deepseek-ai/dsh-agent'
import type { TurnOutcome } from '@dsh-ear/contracts'

/**
 * Map one runtime turn outcome to the native `turn/end` reason.
 * - `completed` → `completed`
 * - `cancelled` → `aborted` with the cancel cause recorded by the driver
 * - `refused` / `failed` / `max-turn-requests` → `error` carrying the
 *   runtime failure facts (message + stable code)
 * - `max-tokens` → `max-tokens`
 */
export function turnEndReasonFor(
  outcome: TurnOutcome,
  cancelCause: TurnEndCancelCause | undefined,
): TurnEndReason {
  switch (outcome.kind) {
    case 'completed':
      return { kind: 'completed' }
    case 'cancelled':
      return { kind: 'aborted', reason: cancelCause ?? { kind: 'user' } }
    case 'max-tokens':
      return { kind: 'max-tokens' }
    case 'refused':
      return {
        kind: 'error',
        error: {
          message: outcome.reason ?? 'the external harness refused the turn',
          code: 'REFUSED',
        },
      }
    case 'max-turn-requests':
      return {
        kind: 'error',
        error: {
          message: 'the external harness exceeded its turn request budget',
          code: 'MAX_TURN_REQUESTS',
        },
      }
    case 'failed':
      return {
        kind: 'error',
        error: { message: outcome.failure.message, code: outcome.failure.code },
      }
  }
}

/** Translate the agent-facing cancel cause into the durable turn-end cause. */
export function cancelCauseFor(cause: AgentCancelCause): TurnEndCancelCause {
  switch (cause.kind) {
    case 'user':
    case 'parent':
    case 'disposed':
      return { kind: cause.kind }
    case 'hook':
      return { kind: 'hook', reason: cause.reason }
  }
}
