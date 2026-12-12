/**
 * Host Capability Port: infrastructure the host lends to the runtime and its
 * adapters. Optional providers (file system, terminals) exist only when the
 * host offers them; an adapter may advertise them to a harness only when the
 * agent definition opted in (AD-05).
 *
 * @module @dsh-ear/core/ports/host-capability
 */

/** Structured logger; implementations must redact nothing on their own, so callers never pass secrets. */
export interface Logger {
  debug(message: string, fields?: Readonly<Record<string, unknown>>): void
  info(message: string, fields?: Readonly<Record<string, unknown>>): void
  warn(message: string, fields?: Readonly<Record<string, unknown>>): void
  error(message: string, fields?: Readonly<Record<string, unknown>>): void
}

/** Host file access lent to a harness that opted in. */
export interface HostFileSystem {
  readTextFile(path: string, options?: { line?: number; limit?: number }): Promise<string>
  writeTextFile(path: string, content: string): Promise<void>
}

/** Host terminal access lent to a harness that opted in. */
export interface HostTerminals {
  create(request: {
    command: string
    args: readonly string[]
    cwd?: string
    env?: Readonly<Record<string, string>>
    outputByteLimit?: number
  }): Promise<{ terminalId: string }>
  output(terminalId: string): Promise<{
    output: string
    truncated: boolean
    exitStatus?: { exitCode: number | null; signal: string | null }
  }>
  waitForExit(terminalId: string): Promise<{ exitCode: number | null; signal: string | null }>
  kill(terminalId: string): Promise<void>
  release(terminalId: string): Promise<void>
}

/** Services the host provides to the core and adapters. */
export interface HostServices {
  readonly clock: { now(): number }
  /** Mint a fresh unique id with the given prefix. */
  readonly ids: { mint(prefix: string): string }
  readonly logger: Logger
  readonly fileSystem?: HostFileSystem
  readonly terminals?: HostTerminals
}
