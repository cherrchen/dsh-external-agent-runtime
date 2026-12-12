/**
 * Entry-face coverage: the host barrel and the shared wire contract are tiny
 * by design — this spec pins their public shape so a refactor cannot silently
 * drop the bare-name anchor or the channel spelling. The client entry's own
 * spec lives in `client-entry.spec.ts`: it must compile under the client
 * tsconfig (JSX + DOM), which the host-side test program deliberately lacks.
 */

import { describe, expect, it } from 'vitest'
import { CHANNEL, apply as hostApply, inject as hostInject } from '../src/index.ts'

describe('plugin entry faces', () => {
  it('host barrel re-exports the wire channel and mounts nothing', () => {
    expect(CHANNEL).toBe('/dsh-ear')
    expect(hostInject).toEqual([])
    expect(() => hostApply()).not.toThrow()
  })
})
