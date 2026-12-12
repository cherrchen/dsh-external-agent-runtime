/**
 * Unit tests for the external `Agent.model` facade: `current()` reports
 * `undefined` (the session controller resolves selections through `ctx.llm`,
 * so no synthetic provider may ever be returned) and `select()` always
 * refuses UNSUPPORTED.
 */

import { describe, expect, it } from 'vitest'
import { isRuntimeError } from '@dsh-ear/contracts'
import { createExternalModel } from '../../src/agent/model.ts'

describe('createExternalModel', () => {
  it('current() is always undefined so no DSH route is ever reported', () => {
    const model = createExternalModel()
    expect(model.current()).toBeUndefined()
  })

  it('select() throws UNSUPPORTED', () => {
    const model = createExternalModel()
    try {
      model.select({ provider: 'p', model: 'm' })
      expect.unreachable('select must throw')
    } catch (error) {
      expect(isRuntimeError(error, 'UNSUPPORTED')).toBe(true)
    }
  })
})
