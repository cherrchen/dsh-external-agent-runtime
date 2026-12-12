/**
 * Pure-fold coverage for `src/client/records.ts`: the wire record envelope
 * narrowing and every per-kind fold the chat nodes consume. No browser, no
 * React — fabricated `SessionEventLike` envelopes only.
 */

import { describe, expect, it } from 'vitest'
import type { SessionEventLike } from '@deepseek-ai/dsh-api-session-controller/client'
import {
  deltaStreamId,
  externalRecordOf,
  foldDeltaStart,
  foldDeltaUpdate,
  foldPlan,
  foldPlanUpdate,
  foldSessionState,
  foldToolCall,
  foldToolCallUpdate,
  foldTurnEnded,
  planContextId,
  toolCallContextId,
} from '../src/client/records.ts'
import { RECORD_PREFIX } from '../src/client/wire.ts'
import type { ObservedToolCall, RuntimeEvent } from '../src/client/wire.ts'

/** One plugin-record envelope as the client event window delivers it. */
function recordEvent(kind: string, seq: number, data?: unknown, time = seq * 1000): SessionEventLike {
  return {
    type: `${RECORD_PREFIX}${kind}`,
    seq,
    time,
    ...(data === undefined ? {} : { data }),
  } as unknown as SessionEventLike
}

/** An `output` record carrying one RuntimeEvent payload. */
function outputEvent(event: RuntimeEvent, seq: number, stream?: string): SessionEventLike {
  return recordEvent('output', seq, {
    event,
    ...(stream === undefined ? {} : { stream }),
  })
}

const TEXT = (text: string) => ({ type: 'text' as const, text })

describe('externalRecordOf', () => {
  it('ignores native events and foreign plugin records', () => {
    expect(
      externalRecordOf({ type: 'user/message', seq: 1, time: 0 } as unknown as SessionEventLike),
    ).toBeUndefined()
    expect(externalRecordOf(recordEvent('binding', 1))).toBeDefined()
    expect(
      externalRecordOf({
        type: 'plugin:other-package/kind',
        seq: 1,
        time: 0,
        data: {},
      } as unknown as SessionEventLike),
    ).toBeUndefined()
    expect(
      externalRecordOf({ type: `${RECORD_PREFIX}bogus`, seq: 1, time: 0 } as unknown as SessionEventLike),
    ).toBeUndefined()
  })

  it('narrows kind, seq, time, runtime event and stream', () => {
    const event = outputEvent(
      { type: 'message.delta', role: 'assistant', content: TEXT('hi') },
      7,
      'stream-1',
    )
    const view = externalRecordOf(event)
    expect(view).toMatchObject({ kind: 'output', seq: 7, time: 7000, stream: 'stream-1' })
    expect(view?.event?.type).toBe('message.delta')
  })

  it('tolerates missing and malformed payloads', () => {
    const noData = externalRecordOf(recordEvent('status', 3))
    expect(noData).toMatchObject({ kind: 'status', seq: 3 })
    expect(noData?.event).toBeUndefined()
    expect(noData?.stream).toBeUndefined()

    const badEvent = externalRecordOf(recordEvent('output', 4, { event: { type: 'not.a.runtime.event' } }))
    expect(badEvent?.event).toBeUndefined()

    const nonRecord = externalRecordOf(recordEvent('turn', 5, 'junk'))
    expect(nonRecord?.kind).toBe('turn')
    expect(nonRecord?.event).toBeUndefined()
  })
})

describe('delta folds', () => {
  const delta = (
    type: 'message.delta' | 'reasoning.delta',
    text: string,
    seq: number,
    extra: { readonly turnId?: string; readonly messageId?: string } = {},
  ): SessionEventLike => {
    const event: RuntimeEvent =
      type === 'message.delta'
        ? { type, role: 'assistant', content: TEXT(text), ...extra }
        : { type, content: TEXT(text), ...extra }
    return outputEvent(event, seq, `s-${seq}`)
  }

  it('starts and updates a message stream', () => {
    const first = foldDeltaStart(
      delta('message.delta', 'Hello', 1, { turnId: 't1', messageId: 'm1' }),
      'message.delta',
    )
    expect(first).toMatchObject({
      firstSeq: 1,
      lastSeq: 1,
      text: 'Hello',
      role: 'assistant',
      turnId: 't1',
      messageId: 'm1',
    })
    const second = foldDeltaUpdate(first!, delta('message.delta', ' world', 2), 'message.delta')
    expect(second).toMatchObject({ firstSeq: 1, lastSeq: 2, text: 'Hello world' })
  })

  it('rejects foreign events and non-text content', () => {
    expect(
      foldDeltaStart(recordEvent('output', 1, { event: { type: 'tool.observed' } }), 'message.delta'),
    ).toBeUndefined()
    const image = outputEvent(
      {
        type: 'message.delta',
        role: 'assistant',
        content: { type: 'image', mimeType: 'image/png', data: 'AA==' },
      },
      2,
    )
    expect(foldDeltaStart(image, 'message.delta')).toBeUndefined()
    expect(
      foldDeltaUpdate(
        { firstSeq: 0, lastSeq: 0, time: 0, text: '' },
        recordEvent('status', 9),
        'message.delta',
      ).text,
    ).toBe('')
  })

  it('keeps reasoning streams role-free', () => {
    const state = foldDeltaStart(delta('reasoning.delta', 'thinking', 3), 'reasoning.delta')
    expect(state).toMatchObject({ text: 'thinking' })
    expect(state && 'role' in state).toBe(false)
    expect(deltaStreamId(externalRecordOf(delta('reasoning.delta', 'x', 4))!)).toBe('s-4')
  })

  it('derives stream ids with a seq fallback', () => {
    const withStream = externalRecordOf(
      outputEvent({ type: 'message.delta', role: 'assistant', content: TEXT('a') }, 10, 'named'),
    )!
    expect(deltaStreamId(withStream)).toBe('named')
    const noStream = externalRecordOf(outputEvent({ type: 'reasoning.delta', content: TEXT('a') }, 11))!
    expect(deltaStreamId(noStream)).toBe('seq:11')
    expect(deltaStreamId(externalRecordOf(recordEvent('status', 12))!)).toBeUndefined()
  })
})

describe('tool-call folds', () => {
  const call = (over: Partial<ObservedToolCall> = {}): ObservedToolCall => ({
    id: 'call-1',
    title: 'Read file',
    kind: 'read',
    status: 'completed',
    origin: 'harness-native',
    content: [],
    locations: [],
    ...over,
  })

  it('folds and replaces the merged snapshot', () => {
    const first = foldToolCall(
      outputEvent({ type: 'tool.observed', call: call({ status: 'in-progress' }) }, 20),
    )
    expect(first?.call.status).toBe('in-progress')
    const second = foldToolCallUpdate(
      first!,
      outputEvent({ type: 'tool.observed', call: call({ status: 'completed' }) }, 21),
    )
    expect(second.call.status).toBe('completed')
    expect(second.firstSeq).toBe(20)
    expect(second.lastSeq).toBe(21)
    expect(second.time).toBe(first!.time)
  })

  it('rejects malformed calls and foreign events', () => {
    expect(
      foldToolCall(
        outputEvent({ type: 'tool.observed', call: { title: 'no id' } as unknown as ObservedToolCall }, 22),
      ),
    ).toBeUndefined()
    expect(foldToolCall(recordEvent('status', 23))).toBeUndefined()
    const view = externalRecordOf(outputEvent({ type: 'tool.observed', call: call() }, 24))!
    expect(toolCallContextId(view)).toBe('call:call-1')
    const noId = externalRecordOf(
      outputEvent({ type: 'tool.observed', call: { id: '' } as unknown as ObservedToolCall }, 25),
    )!
    expect(toolCallContextId(noId)).toBeUndefined()
  })
})

describe('plan folds', () => {
  const entries = [
    { content: 'step one', priority: 'high' as const, status: 'completed' as const },
    { content: 'step two', priority: 'low' as const, status: 'in-progress' as const },
  ]

  it('folds snapshots per turn and session', () => {
    const state = foldPlan(outputEvent({ type: 'plan.updated', turnId: 't9', entries }, 30))
    expect(state).toMatchObject({ firstSeq: 30, turnId: 't9' })
    expect(state?.entries).toHaveLength(2)
    const updated = foldPlanUpdate(
      state!,
      outputEvent({ type: 'plan.updated', entries: entries.slice(0, 1) }, 31),
    )
    expect(updated.entries).toHaveLength(1)
    expect(updated.firstSeq).toBe(30)

    const view = externalRecordOf(outputEvent({ type: 'plan.updated', entries }, 32))!
    expect(planContextId(view)).toBe('plan:session')
    const turnView = externalRecordOf(outputEvent({ type: 'plan.updated', turnId: 't9', entries }, 33))!
    expect(planContextId(turnView)).toBe('plan:t9')
  })

  it('rejects non-array entries and foreign events', () => {
    expect(
      foldPlan(outputEvent({ type: 'plan.updated', entries: 'nope' } as unknown as RuntimeEvent, 34)),
    ).toBeUndefined()
    expect(foldPlan(recordEvent('status', 35))).toBeUndefined()
  })
})

describe('turn and status folds', () => {
  it('emits notices only for non-completed outcomes', () => {
    expect(
      foldTurnEnded(
        recordEvent('turn', 40, {
          event: { type: 'turn.ended', turnId: 't1', outcome: { kind: 'completed' } },
        }),
      ),
    ).toBeUndefined()
    const cancelled = foldTurnEnded(
      recordEvent('turn', 41, {
        event: { type: 'turn.ended', turnId: 't1', outcome: { kind: 'cancelled' } },
      }),
    )
    expect(cancelled).toMatchObject({ seq: 41, turnId: 't1' })
    expect(cancelled?.outcome.kind).toBe('cancelled')
    expect(
      foldTurnEnded(
        recordEvent('turn', 42, { event: { type: 'turn.ended', outcome: { kind: 'cancelled' } } }),
      ),
    ).toBeUndefined()
    expect(
      foldTurnEnded(
        recordEvent('output', 43, {
          event: { type: 'turn.ended', turnId: 't', outcome: { kind: 'cancelled' } },
        }),
      ),
    ).toBeUndefined()
  })

  it('folds every runtime state and its failure', () => {
    for (const state of ['starting', 'idle', 'running', 'detached', 'closing', 'closed', 'failed'] as const) {
      const folded = foldSessionState(recordEvent('status', 50, { event: { type: 'session.state', state } }))
      expect(folded?.state).toBe(state)
    }
    const failed = foldSessionState(
      recordEvent('status', 51, {
        event: {
          type: 'session.state',
          state: 'failed',
          failure: { code: 'RUNTIME_FAILED', message: 'boom' },
        },
      }),
    )
    expect(failed?.failure?.code).toBe('RUNTIME_FAILED')
    expect(
      foldSessionState(recordEvent('status', 52, { event: { type: 'session.state', state: 'bogus' } })),
    ).toBeUndefined()
    expect(
      foldSessionState(recordEvent('turn', 53, { event: { type: 'session.state', state: 'idle' } })),
    ).toBeUndefined()
  })
})
