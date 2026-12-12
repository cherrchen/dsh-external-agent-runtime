/**
 * Client-side merge for the `externalAgentRuntime` session-projection key.
 *
 * The host registers the projection under this key (see
 * `packages/adapter-dsh/src/projection/`); the browser program needs the same
 * `SessionProjectionMap` entry so `useProjection('externalAgentRuntime')` and
 * `faceOf('externalAgentRuntime')` type-check. The value type is the wire
 * mirror in `./wire.ts` — the packed client program must not name
 * `@dsh-ear/*` packages, so this merge duplicates the key declaration the
 * host side makes in `adapter-dsh/src/projection/map.ts`. Both sides agree
 * structurally; drift shows up as a projection field the folds ignore.
 *
 * @module dsh-ear/client/projection
 */

import type {} from '@deepseek-ai/dsh-session-projection/types'
import type { ExternalAgentRuntimeProjection, SessionState } from './wire.ts'

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /**
     * External-session state folded from this plugin's `plugin:` records:
     * ownership marker, runtime status, negotiated capabilities, runtime-owned
     * config options, pending permission/approval asks, and the last turn
     * outcome. `undefined` reads mean "not an external session or nothing
     * reported yet" — consumers must check `isExternal`.
     */
    externalAgentRuntime: ExternalAgentRuntimeProjection
  }
}

/** Read the external-runtime projection value, tolerating absent keys. */
export function externalProjectionOf(
  value: ExternalAgentRuntimeProjection | undefined,
): ExternalAgentRuntimeProjection | undefined {
  return value !== undefined && value.isExternal === true ? value : undefined
}

/** Localized runtime-state key suffix shared by badge and config modal. */
export function runtimeStateKey(
  state: SessionState,
):
  | 'status.starting'
  | 'status.idle'
  | 'status.running'
  | 'status.detached'
  | 'status.closing'
  | 'status.closed'
  | 'status.failed' {
  switch (state) {
    case 'starting':
      return 'status.starting'
    case 'idle':
      return 'status.idle'
    case 'running':
      return 'status.running'
    case 'detached':
      return 'status.detached'
    case 'closing':
      return 'status.closing'
    case 'closed':
      return 'status.closed'
    case 'failed':
      return 'status.failed'
  }
}
