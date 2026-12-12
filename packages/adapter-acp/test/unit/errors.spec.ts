/**
 * Unit tests for ACP error classification and detail sanitization.
 */

import { describe, expect, it } from 'vitest'
import { RequestError } from '@agentclientprotocol/sdk'
import { toAcpError, toAcpFailure, sanitizeDetails } from '../../src/protocol/errors.ts'

const CTX = { operation: 'session/prompt' }

describe('toAcpFailure', () => {
  it('maps auth_required (-32000) to AUTH_REQUIRED with advertised methods', () => {
    const failure = toAcpFailure(RequestError.authRequired(), {
      ...CTX,
      authMethods: [{ id: 'login', name: 'Login' }],
    })
    expect(failure.code).toBe('AUTH_REQUIRED')
    expect(failure.details?.['authMethods']).toEqual([{ id: 'login', name: 'Login' }])
    expect(failure.details?.['rpcCode']).toBe(-32000)
  })

  it('maps session-not-found (-32002) to NOT_FOUND', () => {
    const failure = toAcpFailure(RequestError.sessionNotFound('s1'), CTX)
    expect(failure.code).toBe('NOT_FOUND')
  })

  it('maps protocol violations to PROTOCOL_ERROR', () => {
    for (const error of [
      RequestError.parseError(),
      RequestError.invalidRequest(),
      RequestError.invalidParams(),
      RequestError.methodNotFound('x'),
      RequestError.unsupportedProtocolVersion(2, [1]),
    ]) {
      expect(toAcpFailure(error, CTX).code).toBe('PROTOCOL_ERROR')
    }
  })

  it('maps request-cancelled (-32800) to CANCELLED', () => {
    expect(toAcpFailure(RequestError.requestCancelled(), CTX).code).toBe('CANCELLED')
  })

  it('maps everything else to RUNTIME_FAILED', () => {
    expect(toAcpFailure(RequestError.internalError(), CTX).code).toBe('RUNTIME_FAILED')
    expect(toAcpFailure(new Error('boom'), CTX).code).toBe('RUNTIME_FAILED')
    expect(toAcpFailure('string failure', CTX).code).toBe('RUNTIME_FAILED')
  })

  it('includes operation and sanitized data in details', () => {
    const failure = toAcpFailure(
      new RequestError(-32000, 'no auth', { sessionId: 's1', apiKey: 'sekrit' }),
      CTX,
    )
    expect(failure.details?.['operation']).toBe('session/prompt')
    expect(failure.details?.['data']).toEqual({ sessionId: 's1' })
  })
})

describe('toAcpError', () => {
  it('returns a RuntimeError carrying the classified failure', () => {
    const error = toAcpError(RequestError.authRequired(), CTX)
    expect(error.code).toBe('AUTH_REQUIRED')
    expect(error.toFailure().code).toBe('AUTH_REQUIRED')
  })
})

describe('sanitizeDetails', () => {
  it('drops sensitive keys at any depth and bounds strings', () => {
    const out = sanitizeDetails({
      token: 'x',
      nested: { password: 'y', keep: 'z' },
      list: [{ secretKey: 's', ok: 1 }],
      long: 'x'.repeat(600),
    }) as Record<string, unknown>
    expect(out).not.toHaveProperty('token')
    expect(out['nested']).toEqual({ keep: 'z' })
    expect(out['list']).toEqual([{ ok: 1 }])
    expect(String(out['long'])).toHaveLength(501)
  })

  it('passes primitives through and truncates deep structures', () => {
    expect(sanitizeDetails(42)).toBe(42)
    expect(sanitizeDetails(null)).toBe(null)
    let deep: unknown = 'leaf'
    for (let i = 0; i < 8; i += 1) deep = { next: deep }
    expect(sanitizeDetails(deep)).toBeDefined()
  })
})
