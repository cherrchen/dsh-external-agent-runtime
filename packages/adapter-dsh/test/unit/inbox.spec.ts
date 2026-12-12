/**
 * Unit tests for `ExternalInbox` (the DSH inbox contract implementation:
 * durable `agent/inbox/spliced` appends + live `agent/inbox/*` notifications)
 * and `inboxProjectionDefinition` (the fold that reconstructs pending input
 * from committed splice events, including its corruption rejection).
 */

import { describe, expect, it, vi } from 'vitest'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { AgentEventDispatch } from '@deepseek-ai/dsh-agent'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import { createFakeSession, textMessage } from '../support/fakes.ts'
import { ExternalInbox, inboxProjectionDefinition } from '../../src/agent/inbox.ts'

function harness() {
  const { session, inboxState, appended } = createFakeSession('inbox-test')
  const dispatch = {
    emit: vi.fn(),
    serial: vi.fn(),
    waterfall: vi.fn(),
  } as unknown as AgentEventDispatch
  const onMutation = vi.fn()
  const inbox = new ExternalInbox(() => inboxState, session, dispatch, onMutation)
  return { inbox, inboxState, appended, dispatch, onMutation }
}

function splicedEvents(appended: readonly unknown[]): {
  target: string
  start: number
  removedCount?: number
  inserted: UserMessage[]
  outcome?: string
}[] {
  return appended
    .filter((input): input is [string, never] => Array.isArray(input) && input[0] === 'agent/inbox/spliced')
    .map(([, data]) => data as never)
}

describe('ExternalInbox mutations', () => {
  it('append writes a durable splice and emits inserted', () => {
    const { inbox, inboxState, appended, dispatch, onMutation } = harness()
    const message = textMessage('hello')
    inbox.append('next-turn', message)
    expect(inboxState['next-turn']).toEqual([message])
    expect(inbox.nextTurn).toEqual([message])
    expect(splicedEvents(appended)).toEqual([{ target: 'next-turn', start: 0, inserted: [message] }])
    expect(dispatch.emit).toHaveBeenCalledWith('agent/inbox/inserted', { message })
    expect(onMutation).toHaveBeenCalledTimes(1)
  })

  it('prepend inserts at position 0', () => {
    const { inbox, inboxState } = harness()
    const first = textMessage('first')
    const second = textMessage('second')
    inbox.append('next-turn', first)
    inbox.prepend('next-turn', second)
    expect(inboxState['next-turn'].map((m) => m.id)).toEqual([second.id, first.id])
  })

  it('splice removes and reports discarded messages', () => {
    const { inbox, inboxState, dispatch } = harness()
    const a = textMessage('a')
    const b = textMessage('b')
    inbox.append('next-turn', a)
    inbox.append('next-turn', b)
    const removed = inbox.splice('next-turn', 0, 1, [])
    expect(removed).toEqual([a])
    expect(inboxState['next-turn']).toEqual([b])
    expect(dispatch.emit).toHaveBeenCalledWith('agent/inbox/discarded', { message: a })
  })

  it('splice with negative start resolves from the end', () => {
    const { inbox, inboxState } = harness()
    const a = textMessage('a')
    const b = textMessage('b')
    inbox.append('next-turn', a)
    inbox.append('next-turn', b)
    inbox.splice('next-turn', -1, 1, [textMessage('c')])
    expect(inboxState['next-turn'].map((m) => m.content[0])).toEqual([
      { type: 'text', text: 'a' },
      { type: 'text', text: 'c' },
    ])
  })

  it('a no-op splice writes nothing', () => {
    const { inbox, appended, onMutation } = harness()
    inbox.splice('next-turn', 0, 0, [])
    expect(appended).toHaveLength(0)
    expect(onMutation).not.toHaveBeenCalled()
  })

  it('rejects a duplicate pending message id across both lists', () => {
    const { inbox } = harness()
    const message = textMessage('dup')
    inbox.append('next-turn', message)
    expect(() => inbox.append('next-step', message)).toThrow(/already pending/)
  })

  it('replace and remove locate messages across both targets', () => {
    const { inbox, inboxState } = harness()
    const a = textMessage('a')
    const b = textMessage('b')
    inbox.append('next-turn', a)
    inbox.append('next-step', b)
    const replacement = textMessage('a2')
    expect(inbox.replace(a.id as never, replacement)).toBe(true)
    expect(inboxState['next-turn']).toEqual([replacement])
    expect(inbox.remove(b.id as never)).toBe(true)
    expect(inboxState['next-step']).toEqual([])
    expect(inbox.remove('missing' as never)).toBe(false)
    expect(inbox.replace('missing' as never, replacement)).toBe(false)
  })

  it('clear empties next-step before next-turn', () => {
    const { inbox, inboxState, appended } = harness()
    inbox.append('next-turn', textMessage('t'))
    inbox.append('next-step', textMessage('s'))
    inbox.clear()
    expect(inboxState['next-turn']).toEqual([])
    expect(inboxState['next-step']).toEqual([])
    const targets = splicedEvents(appended).map((splice) => splice.target)
    expect(targets.slice(-2)).toEqual(['next-step', 'next-turn'])
  })

  it('hasPending reflects either list', () => {
    const { inbox } = harness()
    expect(inbox.hasPending).toBe(false)
    inbox.append('next-step', textMessage('s'))
    expect(inbox.hasPending).toBe(true)
  })
})

describe('ExternalInbox.claim', () => {
  it('claims all next-step input plus exactly one next-turn message', () => {
    const { inbox, inboxState, dispatch } = harness()
    const step = textMessage('step')
    const turn1 = textMessage('turn-1')
    const turn2 = textMessage('turn-2')
    inbox.append('next-step', step)
    inbox.append('next-turn', turn1)
    inbox.append('next-turn', turn2)
    const claimed = inbox.claim('next-turn', 7)
    expect(claimed).toEqual([step, turn1])
    expect(inboxState['next-step']).toEqual([])
    expect(inboxState['next-turn']).toEqual([turn2])
    expect(dispatch.emit).toHaveBeenCalledWith('agent/inbox/claimed', { message: step, turn: 7 })
    expect(dispatch.emit).toHaveBeenCalledWith('agent/inbox/claimed', { message: turn1, turn: 7 })
  })

  it('claim on next-step target consumes only next-step input', () => {
    const { inbox, inboxState } = harness()
    const step = textMessage('step')
    const turn = textMessage('turn')
    inbox.append('next-step', step)
    inbox.append('next-turn', turn)
    const claimed = inbox.claim('next-step', 3)
    expect(claimed).toEqual([step])
    expect(inboxState['next-turn']).toEqual([turn])
  })
})

describe('inboxProjectionDefinition', () => {
  const apply = inboxProjectionDefinition.apply
  const init = inboxProjectionDefinition.init

  function spliceEvent(
    seq: number,
    data: {
      target: 'next-turn' | 'next-step'
      start: number
      removedCount?: number
      inserted: UserMessage[]
      outcome?: 'canceled'
    },
  ): SessionEvent {
    return {
      type: 'agent/inbox/spliced',
      seq: seq as never,
      time: 0,
      data,
    } as unknown as SessionEvent
  }

  it('ignores non-splice events', () => {
    const state = init()
    const event = { type: 'turn/start', seq: 0, time: 0, data: { turn: 1 } } as unknown as SessionEvent
    expect(apply(state, event)).toBe(state)
  })

  it('folds splices into pending state', () => {
    let state = init()
    const a = textMessage('a')
    const b = textMessage('b')
    const s = textMessage('s')
    state = apply(state, spliceEvent(0, { target: 'next-turn', start: 0, inserted: [a] }))
    state = apply(state, spliceEvent(1, { target: 'next-turn', start: 1, inserted: [b] }))
    state = apply(state, spliceEvent(2, { target: 'next-step', start: 0, inserted: [s] }))
    expect(state['next-turn']).toEqual([a, b])
    expect(state['next-step']).toEqual([s])
  })

  it('rejects a splice whose start exceeds the list', () => {
    const state = init()
    expect(() => apply(state, spliceEvent(4, { target: 'next-turn', start: 3, inserted: [] }))).toThrow(
      /invalid persisted inbox splice at session seq 4/,
    )
  })

  it('rejects removedCount running past the list end', () => {
    let state = init()
    state = apply(state, spliceEvent(0, { target: 'next-turn', start: 0, inserted: [textMessage('a')] }))
    expect(() =>
      apply(state, spliceEvent(1, { target: 'next-turn', start: 0, removedCount: 5, inserted: [] })),
    ).toThrow(/invalid persisted inbox splice/)
  })

  it('rejects a message id pending in both lists', () => {
    let state = init()
    const a = textMessage('dup')
    state = apply(state, spliceEvent(0, { target: 'next-turn', start: 0, inserted: [a] }))
    expect(() => apply(state, spliceEvent(1, { target: 'next-step', start: 0, inserted: [a] }))).toThrow(
      /invalid persisted inbox splice/,
    )
  })

  it('rejects a duplicate id inside one splice', () => {
    const state = init()
    const a = textMessage('dup')
    expect(() => apply(state, spliceEvent(0, { target: 'next-turn', start: 0, inserted: [a, a] }))).toThrow(
      /invalid persisted inbox splice/,
    )
  })

  it('wire view passes state through', () => {
    const state = init()
    expect(inboxProjectionDefinition.wire.view(state)).toBe(state)
  })
})
