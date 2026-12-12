/**
 * Error classification for the Generic ACP Adapter: JSON-RPC / RequestError
 * values become stable {@link RuntimeFailure} facts. Codes are matched on the
 * wire values ACP defines; everything else is an agent-reported failure.
 *
 * @module @dsh-ear/adapter-acp/protocol/errors
 */

import { RequestError } from '@agentclientprotocol/sdk'
import type { RuntimeErrorCode, RuntimeFailure } from '@dsh-ear/contracts'
import { RuntimeError } from '@dsh-ear/contracts'

/** ACP JSON-RPC error codes (see the protocol's reserved range). */
export const ACP_ERROR_AUTH_REQUIRED = -32000
export const ACP_ERROR_RESOURCE_NOT_FOUND = -32002
export const ACP_ERROR_UNSUPPORTED_PROTOCOL_VERSION = -32022
/** JSON-RPC "request cancelled". */
export const JSONRPC_ERROR_REQUEST_CANCELLED = -32800

const MAX_DETAIL_STRING = 500
const MAX_DETAIL_DEPTH = 4
const SENSITIVE_KEY = /token|secret|passw|api[-_]?key|authoriz|credential|session[-_]?key/i

/**
 * Recursively copy JSON-ish detail data while dropping keys that could carry
 * credentials and bounding size. Used for `error.data` — never trusted input.
 */
export function sanitizeDetails(value: unknown, depth = 0): unknown {
  if (depth > MAX_DETAIL_DEPTH) return '[truncated]'
  if (typeof value === 'string') {
    return value.length > MAX_DETAIL_STRING ? `${value.slice(0, MAX_DETAIL_STRING)}…` : value
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitizeDetails(item, depth + 1))
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY.test(key)) continue
      out[key] = sanitizeDetails(item, depth + 1)
    }
    return out
  }
  return undefined
}

export interface ErrorContext {
  /** Operation name for messages, e.g. `session/new`. */
  readonly operation: string
  /** Advertised auth methods (ids/names only) attached to AUTH_REQUIRED. */
  readonly authMethods?: readonly { id: string; name: string }[]
}

function rpcCode(error: unknown): number | undefined {
  if (error instanceof RequestError) return error.code
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'number') return code
  }
  return undefined
}

function rpcMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function rpcData(error: unknown): unknown {
  if (error instanceof RequestError) return error.data
  if (typeof error === 'object' && error !== null && 'data' in error) {
    return (error as { data?: unknown }).data
  }
  return undefined
}

/**
 * Map an ACP/JSON-RPC failure to a stable runtime failure.
 *
 * - `-32000` → `AUTH_REQUIRED` (advertised auth methods attached, ids/names only)
 * - `-32002` → `NOT_FOUND` (session/resource the agent does not know)
 * - `-32022`, parse/invalid-request/invalid-params/method-not-found → `PROTOCOL_ERROR`
 * - `-32800` → `CANCELLED`
 * - anything else → `RUNTIME_FAILED`
 */
export function toAcpFailure(error: unknown, context: ErrorContext): RuntimeFailure {
  // Already-classified adapter failures (e.g. RUNTIME_EXITED from a dead
  // transport, AUTH_REQUIRED) pass through unchanged.
  if (error instanceof RuntimeError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    }
  }
  const code = rpcCode(error)
  const message = rpcMessage(error)
  const data = rpcData(error)
  const base: Record<string, unknown> = { operation: context.operation }
  if (code !== undefined) base['rpcCode'] = code
  const cleanData = sanitizeDetails(data)
  if (cleanData !== undefined) base['data'] = cleanData
  if (context.authMethods !== undefined && context.authMethods.length > 0) {
    base['authMethods'] = context.authMethods.map(({ id, name }) => ({ id, name }))
  }

  const failureCode = ((): RuntimeErrorCode => {
    switch (code) {
      case ACP_ERROR_AUTH_REQUIRED:
        return 'AUTH_REQUIRED'
      case ACP_ERROR_RESOURCE_NOT_FOUND:
        return 'NOT_FOUND'
      case ACP_ERROR_UNSUPPORTED_PROTOCOL_VERSION:
      case -32700:
      case -32600:
      case -32601:
      case -32602:
        return 'PROTOCOL_ERROR'
      case JSONRPC_ERROR_REQUEST_CANCELLED:
        return 'CANCELLED'
      default:
        return 'RUNTIME_FAILED'
    }
  })()

  return {
    code: failureCode,
    message: `${context.operation} failed: ${message}`,
    details: base,
  }
}

/** Same classification as a throwable {@link RuntimeError}. */
export function toAcpError(error: unknown, context: ErrorContext): RuntimeError {
  const failure = toAcpFailure(error, context)
  return new RuntimeError(failure.code, failure.message, {
    ...(failure.details === undefined ? {} : { details: failure.details }),
    cause: error,
  })
}
