/**
 * Client entry-face coverage: the browser half's inject declaration, channel
 * re-export, and a mount smoke against a stub context.
 *
 * This spec compiles under `tsconfig.test-client.json` — the client face's
 * module merges (`Context.sessions: ISessions`, the SlotMap keys, JSX) must
 * never share a program with the host face's (`Context.sessions:
 * SessionStore`), so it is excluded from `tsconfig.test.json`.
 */

import { describe, expect, it } from 'vitest'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { CHANNEL, apply as clientApply, inject as clientInject } from '../src/client/index.ts'

/**
 * Minimal client-context stub: every service `apply()` touches, no behavior.
 * `slots.inject` invokes its factory so the register calls are exercised too.
 */
function stubClientContext(): ClientContext {
  const dispose = () => {}
  const ctx = {
    get: (name: string) =>
      name === 'connection' ? { rpc: { call: async () => ({ ok: true, value: [] }) } } : undefined,
    sessions: {},
    effect: (callback: () => unknown) => {
      const result = callback()
      return typeof result === 'function' ? result : dispose
    },
    locale: { register: () => dispose },
    uiConversation: { events: { register: () => dispose } },
    slots: {
      inject: (_key: string, factory: () => unknown) => {
        factory()
        return dispose
      },
      register: () => dispose,
    },
  }
  return ctx as unknown as ClientContext
}

describe('client entry face', () => {
  it('shares the wire channel and declares its service seam', () => {
    expect(CHANNEL).toBe('/dsh-ear')
    expect(clientInject).toEqual(['slots', 'locale', 'connection', 'sessions', 'uiConversation'])
  })

  it('applies cleanly against a stub context', () => {
    expect(() => clientApply(stubClientContext())).not.toThrow()
  })
})
