/**
 * The fail-closed creation veto (ADR-0004 decision 4).
 *
 * A serial `agent/created` listener that rejects any agent which is NOT a
 * plugin-owned {@link ExternalAgent} when either:
 *   (a) its session id has a binding in the plugin store (any status) —
 *       "external session restored as native"; or
 *   (b) its session header's `parentSession` has a binding — a native
 *       subagent child of an external session; or
 *   (c) it is a seeded (fork/subagent) session whose inherited prefix
 *       carries one of this plugin's `plugin:` records — a native fork of
 *       an external session. Fork children get a fresh session id and no
 *       `parentSession` header (upstream only sets that for subagent
 *       lineage), so the copied prefix is the only durable evidence; the
 *       binding marker written at publication makes even a never-prompted
 *       external session detectable.
 *
 * `agent/created` dispatch is serial and awaited, so throwing here rejects
 * `agents.announce`, rolls the creation transaction back in reverse, and
 * leaves the persisted log readable. The known limitation — when the plugin
 * is not loaded no listener exists — is documented upstream-seams §8.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { BindingStore } from '@dsh-ear/core'
import type { RuntimeSessionId } from '@dsh-ear/contracts'
import { SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import { ExternalAgent } from '../agent/external-agent.ts'

/** Every record namespace this plugin can write into a session log. */
const EXTERNAL_RECORD_PREFIX = 'plugin:dsh-ear/'

/**
 * Install the veto listener on `ctx`. The returned disposer removes it
 * (owned by the installing effect).
 */
export function installCreationVeto(ctx: Context, bindings: BindingStore): () => void {
  return ctx.on('agent/created', async ({ agent }) => {
    if (agent instanceof ExternalAgent) return
    const sessionId = agent.id
    const binding = await bindings.get(sessionId as unknown as RuntimeSessionId)
    if (binding !== undefined) {
      throw new Error(
        `refusing to publish a native agent for session "${sessionId}": ` +
          `an external-session binding exists (status "${binding.status}", ` +
          `runtime "${binding.runtimeId}"); external sessions are owned by ` +
          `@dsh-ear/adapter-dsh and must be resumed through it`,
      )
    }
    const parent = agent.session.header.parentSession
    if (parent !== undefined) {
      const parentBinding = await bindings.get(parent as unknown as RuntimeSessionId)
      if (parentBinding !== undefined) {
        throw new Error(
          `refusing to publish native fork "${sessionId}" of external session ` +
            `"${String(parent)}": forks of external sessions are not supported`,
        )
      }
    }
    if (agent.session.header.isSeeded === true) {
      const marker = firstExternalRecord(agent.session)
      if (marker !== undefined) {
        throw new Error(
          `refusing to publish native fork "${sessionId}": its inherited ` +
            `prefix carries external-session record "${marker.type}" at seq ` +
            `${marker.seq}; forks of external sessions are not supported`,
        )
      }
    }
  })
}

/**
 * First plugin record inside the fork-inherited prefix, if any. The scan is
 * bounded to `[0, inheritedEventCount)` — the verbatim copy of the source
 * log — so a native session's own events are never inspected. Seeded
 * creation is per-session (not a hot path), so the linear scan is cheap
 * enough; it early-exits on the first match.
 */
function firstExternalRecord(session: Session): SessionEvent | undefined {
  for (const event of session.snapshotEvents(SessionLogOffset(0), session.inheritedEventCount)) {
    if (event.type.startsWith(EXTERNAL_RECORD_PREFIX)) return event
  }
  return undefined
}
