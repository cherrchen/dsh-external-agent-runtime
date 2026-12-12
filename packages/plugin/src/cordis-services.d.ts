/**
 * Cordis service-key declarations for this plugin's composition.
 *
 * This file is deliberately a `.d.ts`: the augmentations below name
 * `@dsh-ear/*` types, and declaration files are never emit targets — keeping
 * them here means the packed `lib/types/**` never contains a workspace
 * specifier (the tarball must not reference `@dsh-ear/*` anywhere).
 *
 * @module dsh-ear/cordis-services
 */

import type { RuntimeService } from '@dsh-ear/core'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /**
     * The composed external-agent runtime: the {@link RuntimeService} the
     * integration is built on. Other plugins consume the
     * `ExternalAgentRuntimeApi` surface (plus `tools` and `dispose()`) here.
     */
    externalAgentRuntime: RuntimeService
  }
}
