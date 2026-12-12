/**
 * Unit tests for the runtime-outcome → native `turn/end` reason mapping and
 * the agent cancel-cause translation. Pure functions; no DSH runtime needed.
 */

import { describe, expect, it } from 'vitest'
import { RuntimeError } from '@dsh-ear/contracts'
import type { TurnOutcome } from '@dsh-ear/contracts'
import { cancelCauseFor, turnEndReasonFor } from '../../src/agent/outcomes.ts'

describe('turnEndReasonFor', () => {
  it('maps completed to completed', () => {
    expect(turnEndReasonFor({ kind: 'completed' }, undefined)).toEqual({ kind: 'completed' })
  })

  it('maps cancelled to aborted with the recorded cancel cause', () => {
    expect(turnEndReasonFor({ kind: 'cancelled' }, { kind: 'user' })).toEqual({
      kind: 'aborted',
      reason: { kind: 'user' },
    })
    expect(turnEndReasonFor({ kind: 'cancelled' }, { kind: 'disposed' })).toEqual({
      kind: 'aborted',
      reason: { kind: 'disposed' },
    })
  })

  it('defaults a cancelled turn without a recorded cause to user', () => {
    expect(turnEndReasonFor({ kind: 'cancelled' }, undefined)).toEqual({
      kind: 'aborted',
      reason: { kind: 'user' },
    })
  })

  it('maps max-tokens to max-tokens', () => {
    expect(turnEndReasonFor({ kind: 'max-tokens' }, undefined)).toEqual({ kind: 'max-tokens' })
  })

  it('maps refused to an error carrying the harness reason', () => {
    expect(turnEndReasonFor({ kind: 'refused', reason: 'policy' }, undefined)).toEqual({
      kind: 'error',
      error: { message: 'policy', code: 'REFUSED' },
    })
    expect(turnEndReasonFor({ kind: 'refused' }, undefined)).toEqual({
      kind: 'error',
      error: { message: 'the external harness refused the turn', code: 'REFUSED' },
    })
  })

  it('maps max-turn-requests to an error', () => {
    expect(turnEndReasonFor({ kind: 'max-turn-requests' }, undefined)).toEqual({
      kind: 'error',
      error: {
        message: 'the external harness exceeded its turn request budget',
        code: 'MAX_TURN_REQUESTS',
      },
    })
  })

  it('maps failed to an error carrying the runtime failure facts', () => {
    const outcome: TurnOutcome = {
      kind: 'failed',
      failure: { code: 'PROTOCOL_ERROR', message: 'wire broke' },
    }
    expect(turnEndReasonFor(outcome, undefined)).toEqual({
      kind: 'error',
      error: { message: 'wire broke', code: 'PROTOCOL_ERROR' },
    })
  })
})

describe('cancelCauseFor', () => {
  it('passes through user/parent/disposed causes', () => {
    expect(cancelCauseFor({ kind: 'user' })).toEqual({ kind: 'user' })
    expect(cancelCauseFor({ kind: 'parent' })).toEqual({ kind: 'parent' })
    expect(cancelCauseFor({ kind: 'disposed' })).toEqual({ kind: 'disposed' })
  })

  it('carries the hook reason', () => {
    expect(cancelCauseFor({ kind: 'hook', reason: 'compaction' })).toEqual({
      kind: 'hook',
      reason: 'compaction',
    })
  })
})

describe('RuntimeError round-trip through the mapping', () => {
  it('a RuntimeError failure keeps its stable code', () => {
    const failure = new RuntimeError('RUNTIME_EXITED', 'harness died').toFailure()
    expect(turnEndReasonFor({ kind: 'failed', failure }, undefined)).toEqual({
      kind: 'error',
      error: { message: 'harness died', code: 'RUNTIME_EXITED' },
    })
  })
})
