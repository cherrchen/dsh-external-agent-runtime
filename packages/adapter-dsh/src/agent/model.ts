/**
 * `Agent.model` for external sessions: `current()` reports `undefined` and
 * `select()` refuses (AD-08, ADR-0004 decision 5).
 *
 * `current()` must NOT return a synthetic selection: the session controller
 * resolves the current selection through `ctx.llm` for image-capable prompts,
 * and any provider id we fabricate would fail that lookup. `undefined` is the
 * honest answer — the harness owns model choice, not DSH.
 */

import type { Model } from '@deepseek-ai/dsh-agent'
import { unsupported } from '@dsh-ear/contracts'

/**
 * Provider tag on `Agent.options` only — honest metadata marking the agent
 * as externally driven. It is NEVER returned by `model.current()` (see the
 * module doc) and is not a DSH provider route.
 */
export const EXTERNAL_MODEL_PROVIDER = 'dsh-ear'

/**
 * Model facade for one external session.
 * @returns a `Model` whose `current()` is always `undefined`.
 */
export function createExternalModel(): Model {
  return {
    current(): undefined {
      return undefined
    },
    select(_selection): void {
      throw unsupported(
        'model.select',
        'external agent sessions do not use DSH model selection; configure the model on the harness side',
      )
    },
  }
}
