/**
 * The framework error model. Every failure that crosses a port carries a
 * stable {@link RuntimeErrorCode}; callers branch on the code, never on the
 * message text.
 *
 * @module @dsh-ear/contracts/errors
 */

/** Stable failure codes shared by every port and adapter. */
export type RuntimeErrorCode =
  /** The operation is not supported by this runtime, agent, session, or capability state (AD-08). */
  | 'UNSUPPORTED'
  /** A referenced definition, runtime, session, binding, tool, or request does not exist. */
  | 'NOT_FOUND'
  /** The target exists but its lifecycle state forbids the operation (e.g. prompt on a closed session). */
  | 'INVALID_STATE'
  /** Input failed validation (schema, ids, cwd, content kinds). */
  | 'INVALID_INPUT'
  /** An identity already exists (duplicate registration, name collision). */
  | 'CONFLICT'
  /** The external harness requires authentication before it can serve the request. */
  | 'AUTH_REQUIRED'
  /** The external harness violated or could not negotiate its protocol. */
  | 'PROTOCOL_ERROR'
  /** The external harness process exited or its transport closed. */
  | 'RUNTIME_EXITED'
  /** The external harness could not be started. */
  | 'RUNTIME_START_FAILED'
  /** The external harness reported a failure for a request. */
  | 'RUNTIME_FAILED'
  /** A persisted binding cannot be resumed natively; the session fails closed. */
  | 'RESUME_UNAVAILABLE'
  /** The operation was cancelled by its caller or by session/runtime disposal. */
  | 'CANCELLED'
  /** The operation exceeded its deadline. */
  | 'TIMEOUT'
  /** The caller is not authorized (no grant, revoked grant, wrong session, wrong contributor). */
  | 'UNAUTHORIZED'
  /** The framework, a port implementation, or a contributed tool failed unexpectedly. */
  | 'INTERNAL'

/** Serializable failure facts; safe to persist, log, and send over a wire. */
export interface RuntimeFailure {
  readonly code: RuntimeErrorCode
  readonly message: string
  /** Machine-readable details; must be JSON-serializable and free of secrets. */
  readonly details?: Readonly<Record<string, unknown>>
}

/** The single error class thrown across ports. */
export class RuntimeError extends Error implements RuntimeFailure {
  override readonly name = 'RuntimeError'
  readonly code: RuntimeErrorCode
  readonly details?: Readonly<Record<string, unknown>>

  /**
   * @param code - stable failure code.
   * @param message - human-readable, actionable description without secrets.
   * @param options - optional JSON details and the underlying cause.
   */
  constructor(
    code: RuntimeErrorCode,
    message: string,
    options: { details?: Readonly<Record<string, unknown>>; cause?: unknown } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.code = code
    if (options.details !== undefined) this.details = options.details
  }

  /** @returns the serializable facts of this error. */
  toFailure(): RuntimeFailure {
    return this.details === undefined
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, details: this.details }
  }
}

/**
 * Build the canonical `UNSUPPORTED` error so every "not supported" answer looks
 * the same regardless of which layer refused.
 * @param operation - the refused operation, e.g. `session.steer`.
 * @param reason - why it is unsupported here.
 * @returns the error to throw.
 */
export function unsupported(operation: string, reason: string): RuntimeError {
  return new RuntimeError('UNSUPPORTED', `${operation} is not supported: ${reason}`, {
    details: { operation, reason },
  })
}

/**
 * @param error - any thrown value.
 * @returns whether it is a {@link RuntimeError}, optionally with the given code.
 */
export function isRuntimeError(error: unknown, code?: RuntimeErrorCode): error is RuntimeError {
  return error instanceof RuntimeError && (code === undefined || error.code === code)
}

/**
 * Normalize any thrown value into serializable failure facts.
 * @param error - any thrown value.
 * @returns the failure facts; non-framework errors become `INTERNAL`.
 */
export function toRuntimeFailure(error: unknown): RuntimeFailure {
  if (error instanceof RuntimeError) return error.toFailure()
  return { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) }
}
