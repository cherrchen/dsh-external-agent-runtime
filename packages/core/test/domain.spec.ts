/**
 * Unit tests for the pure domain rules: session-state predicates, binding
 * transitions, capability/content checks and contributed-tool naming.
 */

import { describe, expect, it } from 'vitest'
import { SUPPORTED, brandId, unsupportedCapability } from '@dsh-ear/contracts'
import type {
  AgentCapabilities,
  AgentDefinitionId,
  ExternalSessionId,
  InputContent,
  RuntimeBinding,
  RuntimeId,
  RuntimeSessionId,
  SessionState,
} from '@dsh-ear/contracts'
import {
  bindingIsResumable,
  canSubmitIn,
  exposedNameBase,
  isAttachedState,
  isTerminalState,
  isValidToolName,
  nextBinding,
  resolveExposedNames,
  sanitizeContributorId,
  steeringSupported,
  cancelSupported,
  configurationSupported,
  toolExposureBlocker,
  unsupportedContentReason,
} from '../src/domain/index.ts'

const STATES: SessionState[] = ['starting', 'idle', 'running', 'detached', 'closing', 'closed', 'failed']

describe('session-state predicates', () => {
  it('classifies terminal, attached and submittable states', () => {
    for (const state of STATES) {
      expect(isTerminalState(state)).toBe(['closing', 'closed', 'failed'].includes(state))
      expect(isAttachedState(state)).toBe(state === 'idle' || state === 'running')
      expect(canSubmitIn(state)).toBe(!['closing', 'closed', 'failed'].includes(state))
    }
  })
})

function bindingFixture(patch?: Partial<RuntimeBinding>): RuntimeBinding {
  return {
    sessionId: brandId<RuntimeSessionId>('s-1'),
    runtimeId: brandId<RuntimeId>('rt'),
    agentDefinitionId: brandId<AgentDefinitionId>('agent'),
    externalSessionId: brandId<ExternalSessionId>('ext-1'),
    cwd: '/w',
    resumeStrategy: 'resume',
    status: 'active',
    createdAt: 10,
    updatedAt: 10,
    revision: 3,
    ...patch,
  }
}

describe('binding transitions', () => {
  it('bumps revision, stamps updatedAt and preserves identity fields', () => {
    const before = bindingFixture()
    const after = nextBinding(before, { status: 'closed' }, 99)
    expect(after.revision).toBe(4)
    expect(after.updatedAt).toBe(99)
    expect(after.status).toBe('closed')
    expect(after.sessionId).toBe(before.sessionId)
    expect(after.externalSessionId).toBe(before.externalSessionId)
    expect(before.status).toBe('active')
  })

  it('treats only active bindings as resumable', () => {
    expect(bindingIsResumable(bindingFixture())).toBe(true)
    expect(bindingIsResumable(bindingFixture({ status: 'closed' }))).toBe(false)
    expect(bindingIsResumable(bindingFixture({ status: 'unrecoverable' }))).toBe(false)
  })
})

function caps(patch?: {
  session?: Partial<AgentCapabilities['session']>
  input?: Partial<AgentCapabilities['input']>
  injection?: AgentCapabilities['tools']['injection']
  transports?: AgentCapabilities['tools']['transports']
  configuration?: AgentCapabilities['configuration']
}): AgentCapabilities {
  const NO = unsupportedCapability('no')
  return {
    session: {
      resume: SUPPORTED,
      load: SUPPORTED,
      fork: NO,
      list: NO,
      close: SUPPORTED,
      steering: SUPPORTED,
      cancel: SUPPORTED,
      ...patch?.session,
    },
    input: {
      text: true,
      image: NO,
      audio: NO,
      embeddedResource: NO,
      resourceLink: NO,
      ...patch?.input,
    },
    tools: {
      injection: patch?.injection ?? 'none',
      transports: patch?.transports ?? [],
    },
    permissionRequests: SUPPORTED,
    plans: NO,
    configuration: patch?.configuration ?? SUPPORTED,
  }
}

describe('capability checks', () => {
  it('accepts text always and rejects unnegotiated content kinds by name', () => {
    const capabilities = caps()
    const text: InputContent[] = [{ type: 'text', text: 'hi' }]
    expect(unsupportedContentReason(capabilities, text)).toBeUndefined()
    const image: InputContent[] = [{ type: 'image', mimeType: 'image/png', data: 'AA==' }]
    const reason = unsupportedContentReason(capabilities, image)
    expect(reason).toContain('image')
    expect(reason).toContain('not supported')
  })

  it('reports the first unsupported kind in a mixed batch', () => {
    const capabilities = caps({ input: { image: SUPPORTED } })
    const mixed: InputContent[] = [
      { type: 'text', text: 'hi' },
      { type: 'image', mimeType: 'image/png', data: 'AA==' },
      { type: 'audio', mimeType: 'audio/wav', data: 'AA==' },
    ]
    expect(unsupportedContentReason(capabilities, mixed)).toContain('audio')
  })

  it('reads the session and configuration capability predicates', () => {
    const on = caps()
    const off = caps({
      session: {
        steering: unsupportedCapability('no steer'),
        cancel: unsupportedCapability('no cancel'),
      },
      configuration: unsupportedCapability('no config'),
    })
    expect(steeringSupported(on)).toBe(true)
    expect(cancelSupported(on)).toBe(true)
    expect(configurationSupported(on)).toBe(true)
    expect(steeringSupported(off)).toBe(false)
    expect(cancelSupported(off)).toBe(false)
    expect(configurationSupported(off)).toBe(false)
  })

  it('blocks tool exposure for injection none or transport mismatch', () => {
    expect(toolExposureBlocker(caps({ injection: 'none' }), ['http'])).toContain('no host-provided tools')
    expect(toolExposureBlocker(caps({ injection: 'live', transports: ['stdio'] }), ['http'])).toContain(
      'transport',
    )
    expect(
      toolExposureBlocker(caps({ injection: 'live', transports: ['http', 'stdio'] }), ['http']),
    ).toBeUndefined()
  })
})

describe('tool naming', () => {
  it('validates contributed names against the contract pattern', () => {
    for (const good of ['a', 'Tool_1-x', 'a'.repeat(64)]) {
      expect(isValidToolName(good)).toBe(true)
    }
    for (const bad of ['', '1abc', 'has space', 'a'.repeat(65), 'dot.name', '_lead']) {
      expect(isValidToolName(bad)).toBe(false)
    }
  })

  it('sanitizes contributor ids and derives the exposed base name', () => {
    expect(sanitizeContributorId('c.one/two')).toBe('c_one_two')
    expect(exposedNameBase('c.one', 'tool')).toBe('c_one__tool')
  })

  it('truncates long exposed names to 64 chars', () => {
    const name = exposedNameBase('contributor', 'x'.repeat(80))
    expect(name.length).toBe(64)
  })

  it('resolves collisions deterministically with _2, _3 suffixes', () => {
    const resolved = resolveExposedNames([
      { key: 'a', contributorId: 'c.one', name: 'tool' },
      { key: 'b', contributorId: 'c_one', name: 'tool' },
      { key: 'c', contributorId: 'c.one', name: 'other' },
    ])
    expect(resolved.get('a')).toBe('c_one__tool')
    expect(resolved.get('b')).toBe('c_one__tool_2')
    expect(resolved.get('c')).toBe('c_one__other')
  })

  it('keeps suffixed names within the 64-char limit', () => {
    const longName = 'x'.repeat(60)
    const resolved = resolveExposedNames([
      { key: 'a', contributorId: 'contributor', name: longName },
      { key: 'b', contributorId: 'contributor', name: longName },
    ])
    for (const name of resolved.values()) {
      expect(name.length).toBeLessThanOrEqual(64)
    }
    expect(resolved.get('a')).not.toBe(resolved.get('b'))
  })
})
