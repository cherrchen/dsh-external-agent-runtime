/**
 * Protocol replay: recorded ACP wire transcripts (captured from the fixture
 * agent — and later real harnesses — by scripts/capture-acp-transcript.mjs)
 * are served by fixtures/replay-agent.mjs, a fake harness that answers client
 * requests with the recorded agent→client messages. The adapter's projected
 * RuntimeEvent sequence must stay byte-stable: these snapshots are the
 * regression contract for the projection layer.
 */

import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brandId } from '@dsh-ear/contracts'
import type { AgentDefinition, AgentDefinitionId, RuntimeEventEnvelope, RuntimeId } from '@dsh-ear/contracts'
import { createRuntimeService } from '@dsh-ear/core'
import {
  InMemoryBindingStore,
  createTestHost,
  createTestSchemaValidator,
  staticAgents,
} from '@dsh-ear/testing'
import { createAcpRuntime } from '@dsh-ear/adapter-acp'

const FIXTURES = fileURLToPath(new URL('./fixtures', import.meta.url))
const REPLAY_AGENT = join(FIXTURES, 'replay-agent.mjs')

const transcripts = readdirSync(FIXTURES)
  .filter((name) => name.endsWith('.jsonl'))
  .sort()

/** Project envelopes to a stable, wall-clock-free shape for snapshotting. */
function project(events: readonly RuntimeEventEnvelope[]): unknown[] {
  return events.map((envelope) => ({
    seq: envelope.seq,
    ...(envelope.replay === true ? { replay: true } : {}),
    event: envelope.event,
  }))
}

describe('protocol replay', () => {
  for (const file of transcripts) {
    const name = file.replace(/\.jsonl$/, '')
    it(`replays ${name} to a stable event sequence`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'ear-acp-replay-'))
      try {
        const transcriptPath = join(FIXTURES, file)
        const agent: AgentDefinition = {
          id: brandId<AgentDefinitionId>(`agent-${name}`),
          displayName: `Replay ${name}`,
          runtimeId: brandId<RuntimeId>('acp'),
          launch: {
            command: process.execPath,
            args: [REPLAY_AGENT],
            env: { REPLAY_TRANSCRIPT: transcriptPath },
          },
        }
        const service = createRuntimeService({
          runtimes: [createAcpRuntime()],
          agents: staticAgents([agent]),
          bindings: new InMemoryBindingStore(),
          host: createTestHost(),
          schemaValidator: createTestSchemaValidator(),
        })
        const events: RuntimeEventEnvelope[] = []
        const session = await service.createSession({ agentId: agent.id, cwd: dir })
        session.subscribe((envelope) => events.push(envelope))
        // Answer permission requests like the capture did: first allow option.
        session.subscribe((envelope) => {
          const event = envelope.event
          if (event.type !== 'permission.requested') return
          const allow =
            event.request.options.find((option) => option.kind.startsWith('allow')) ??
            event.request.options[0]
          if (allow !== undefined) {
            session.respondToPermission(event.request.id, {
              kind: 'selected',
              optionId: allow.optionId,
            })
          }
        })
        await session.submit([{ type: 'text', text: 'Reply with exactly the word OK and do nothing else.' }])
        await session.whenIdle()
        await session.close()
        await service.dispose()
        // Strict-JSON baseline (prettier-stable); deterministic, so a missing
        // file is regenerated and an existing one must match byte-for-byte.
        const snapshotPath = join(FIXTURES, `${name}.events.json`)
        const actual = `${JSON.stringify(project(events), null, 2)}\n`
        if (!existsSync(snapshotPath)) {
          writeFileSync(snapshotPath, actual)
        }
        expect(actual).toBe(readFileSync(snapshotPath, 'utf8'))
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }, 30_000)
  }

  it('has at least one transcript fixture', () => {
    expect(transcripts.length).toBeGreaterThan(0)
  })
})
