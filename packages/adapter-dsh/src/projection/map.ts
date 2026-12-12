/**
 * The `externalAgentRuntime` session-projection key, merged into the client
 * projection table. This file is the client-safe outlet: it imports only the
 * pure `/types` surface of `dsh-session-projection` plus contract types, so
 * the browser program can pull the merge without dragging host-side cordis
 * merges into its type graph (the `dsh-goal` `types.ts` precedent).
 *
 * @module @dsh-ear/adapter-dsh/projection-map
 */

import type {} from '@deepseek-ai/dsh-session-projection/types'
import type { ExternalAgentRuntimeProjection } from '@dsh-ear/contracts'

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /**
     * External-session state folded from this plugin's `plugin:` records:
     * ownership marker, runtime status, negotiated capabilities, runtime-owned
     * config options, pending permission/approval asks, and the last turn
     * outcome. `undefined`/absent-key reads mean "not an external session or
     * nothing reported yet" — consumers must check `isExternal`.
     */
    externalAgentRuntime: ExternalAgentRuntimeProjection
  }
}

export type { ExternalAgentRuntimeProjection } from '@dsh-ear/contracts'
