/**
 * Deterministic test host: a manual clock, sequential id minting and a
 * recording logger. Every runtime-core contract test builds on this so time
 * and identity are reproducible.
 *
 * @module @dsh-ear/testing/test-host
 */

import type { HostServices, Logger } from '@dsh-ear/core'

export interface LogEntry {
  readonly level: 'debug' | 'info' | 'warn' | 'error'
  readonly message: string
  readonly fields?: Readonly<Record<string, unknown>>
}

/** A {@link HostServices} whose clock only moves when told to. */
export interface TestHost extends HostServices {
  readonly clock: {
    now(): number
    /** Move the clock forward; returns the new value. */
    advance(ms: number): number
    /** Set the clock absolutely. */
    set(ms: number): void
  }
  /** Sequential, deterministic ids: `<prefix>-1`, `<prefix>-2`, … */
  readonly ids: { mint(prefix: string): string }
  readonly logger: Logger & { readonly entries: readonly LogEntry[] }
}

/**
 * @param options.now - starting epoch milliseconds (default `0`).
 * @returns a deterministic host.
 */
export function createTestHost(options?: { now?: number }): TestHost {
  let now = options?.now ?? 0
  let counter = 0
  const entries: LogEntry[] = []
  const record =
    (level: LogEntry['level']) =>
    (message: string, fields?: Readonly<Record<string, unknown>>): void => {
      entries.push(fields === undefined ? { level, message } : { level, message, fields })
    }
  return {
    clock: {
      now: () => now,
      advance: (ms: number) => {
        now += ms
        return now
      },
      set: (ms: number) => {
        now = ms
      },
    },
    ids: {
      mint: (prefix: string) => {
        counter += 1
        return `${prefix}-${counter}`
      },
    },
    logger: {
      debug: record('debug'),
      info: record('info'),
      warn: record('warn'),
      error: record('error'),
      entries,
    },
  }
}
