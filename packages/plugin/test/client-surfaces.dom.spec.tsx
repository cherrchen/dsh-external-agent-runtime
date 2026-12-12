/**
 * DOM interaction tests for the slot surfaces (`src/client/surfaces.tsx`)
 * under jsdom + @testing-library/react — the paths server-render cannot
 * reach: effect-driven roster loading, directory browse, session creation,
 * the config modal's apply flow, and failure reporting.
 *
 * The primitives stub forwards the props these components actually use
 * (button clicks, input changes, select changes, modal open state), so the
 * assertions exercise the real component logic end to end minus the real
 * primitive visuals.
 */
// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { UiWorkspace } from '@deepseek-ai/dsh-client-ui-workspace/client'
import { ExternalSessionBadge, HeroExternalSessionEntry } from '../src/client/surfaces.tsx'
import type { ExternalSessionBadgeProps, HeroExternalSessionEntryProps } from '../src/client/surfaces.tsx'
import type { ExternalAgentRuntimeClient } from '../src/client/rpc.ts'
import { zh } from '../src/client/locales.ts'
import type { AgentDefinition, ConfigOption, ExternalAgentRuntimeProjection } from '../src/client/wire.ts'

afterEach(cleanup)

const sid = (value: string): SessionId => value as SessionId

const t = (key: string, vars?: Record<string, unknown>): string => {
  let text = zh[key as keyof typeof zh] ?? key
  if (vars !== undefined) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${name}}`, String(value))
    }
  }
  return text
}

const agent: AgentDefinition = {
  id: 'def-1',
  displayName: 'Agent One',
  runtimeId: 'acp',
  launch: { command: 'agent-one', args: [] },
}

const modelOption: ConfigOption = {
  id: 'model',
  name: 'Model',
  category: 'model',
  currentValue: 'm1',
  values: [
    { value: 'm1', name: 'Model One' },
    { value: 'm2', name: 'Model Two' },
  ],
}

const externalProjection = (
  over: Partial<ExternalAgentRuntimeProjection> = {},
): ExternalAgentRuntimeProjection =>
  ({
    isExternal: true,
    agentDefinitionId: 'def-1',
    runtimeState: 'running',
    configOptions: [modelOption],
    commands: [],
    pendingPermissions: [],
    pendingApprovals: [],
    ...over,
  }) as ExternalAgentRuntimeProjection

interface ClientMock {
  readonly client: ExternalAgentRuntimeClient
  readonly calls: {
    listAgents: number
    createExternalSession: { agentId: string; cwd: string }[]
    setConfigOption: { sessionId: string; optionId: string; value: string }[]
  }
  readonly fail: {
    listAgents?: Error
    create?: Error
    setConfig?: Error
  }
}

function clientMock(fail: ClientMock['fail'] = {}): ClientMock {
  const calls: ClientMock['calls'] = {
    listAgents: 0,
    createExternalSession: [],
    setConfigOption: [],
  }
  const client = {
    listAgents: vi.fn(async () => {
      calls.listAgents += 1
      if (fail.listAgents !== undefined) throw fail.listAgents
      return [agent]
    }),
    probeAgent: vi.fn(async () => ({ ok: true }) as never),
    createExternalSession: vi.fn(async (agentId: string, cwd: string) => {
      calls.createExternalSession.push({ agentId, cwd })
      if (fail.create !== undefined) throw fail.create
      return 's-new'
    }),
    getBinding: vi.fn(async () => ({}) as never),
    listBindings: vi.fn(async () => [] as never),
    configOptions: vi.fn(async () => [] as never),
    setConfigOption: vi.fn(async (sessionId: string, optionId: string, value: string) => {
      calls.setConfigOption.push({ sessionId, optionId, value })
      if (fail.setConfig !== undefined) throw fail.setConfig
      return [modelOption]
    }),
    respondToPermission: vi.fn(async () => {}),
    closeSession: vi.fn(async () => {}),
  } as unknown as ExternalAgentRuntimeClient
  return { client, calls, fail }
}

const sessions = {
  list: {
    getSnapshot: () => ({
      ids: [sid('s-1')],
      byId: {
        's-1': {
          id: sid('s-1'),
          displayTitle: 's-1',
          cwd: '/work/current',
          running: false,
          blank: false,
          retainedBy: {},
          updatedAt: 1,
        },
      },
      phase: 'ready',
      projectionsBySession: {},
    }),
  },
} as unknown as ISessions

function workspaceMock(pick: string | null = '/picked/dir') {
  return {
    pickDirectory: vi.fn(async () => pick),
    openSession: vi.fn(),
  } as unknown as UiWorkspace & {
    pickDirectory: ReturnType<typeof vi.fn>
    openSession: ReturnType<typeof vi.fn>
  }
}

function projectionProp(value: unknown) {
  return (_key: string, selector?: (v: unknown) => unknown) =>
    selector === undefined ? value : selector(value)
}

function entryProps(over: Record<string, unknown> = {}) {
  const { client, calls } = clientMock()
  const workspace = workspaceMock()
  return {
    props: {
      client,
      workspace,
      sessions,
      sessionId: sid('s-1'),
      useProjection: projectionProp(undefined),
      reportFailure: () => {},
      t,
      ...over,
    } as unknown as HeroExternalSessionEntryProps,
    calls,
    workspace,
  }
}

describe('create dialog flow (hero entry)', () => {
  it('loads agents, submits cwd + agent, creates and opens the session', async () => {
    const { props, calls, workspace } = entryProps()
    render(<HeroExternalSessionEntry {...props} />)

    fireEvent.click(screen.getByRole('button', { name: zh['action.newExternal'] }))
    // The roster resolves asynchronously; the ready phase shows agent + cwd.
    await screen.findByDisplayValue('/work/current')
    expect(calls.listAgents).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: zh['create.submit'] }))
    await waitFor(() => {
      expect(calls.createExternalSession).toEqual([{ agentId: 'def-1', cwd: '/work/current' }])
    })
    expect(workspace.openSession).toHaveBeenCalledWith('s-new')
    // Dialog closed: the cancel button only exists while it is open.
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: zh['create.cancel'] })).toBeNull()
    })
  })

  it('browses for a directory and submits the picked cwd', async () => {
    const { props, calls, workspace } = entryProps()
    render(<HeroExternalSessionEntry {...props} />)
    fireEvent.click(screen.getByRole('button', { name: zh['action.newExternal'] }))
    await screen.findByDisplayValue('/work/current')

    fireEvent.click(screen.getByRole('button', { name: zh['create.browse'] }))
    await waitFor(() => {
      expect(screen.getByDisplayValue('/picked/dir')).toBeTruthy()
    })
    expect(workspace.pickDirectory).toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: zh['create.submit'] }))
    await waitFor(() => {
      expect(calls.createExternalSession).toEqual([{ agentId: 'def-1', cwd: '/picked/dir' }])
    })
  })

  it('shows the roster error when listAgents fails', async () => {
    const mock = clientMock({ listAgents: new Error('roster down') })
    const { props } = entryProps({ client: mock.client })
    render(<HeroExternalSessionEntry {...props} />)
    fireEvent.click(screen.getByRole('button', { name: zh['action.newExternal'] }))
    await screen.findByText(new RegExp(zh['create.error'].split('{message}')[0]!))
    expect(screen.getByRole('alert').textContent).toContain('roster down')
  })

  it('shows the empty-roster hint when no agents are configured', async () => {
    const mock = clientMock()
    ;(mock.client.listAgents as ReturnType<typeof vi.fn>).mockResolvedValue([])
    const { props } = entryProps({ client: mock.client })
    render(<HeroExternalSessionEntry {...props} />)
    fireEvent.click(screen.getByRole('button', { name: zh['action.newExternal'] }))
    await screen.findByText(zh['create.noAgents'])
  })

  it('keeps the dialog open and reports submit failures', async () => {
    const mock = clientMock({ create: new Error('spawn refused') })
    const { props } = entryProps({ client: mock.client })
    render(<HeroExternalSessionEntry {...props} />)
    fireEvent.click(screen.getByRole('button', { name: zh['action.newExternal'] }))
    await screen.findByDisplayValue('/work/current')

    fireEvent.click(screen.getByRole('button', { name: zh['create.submit'] }))
    await waitFor(() => {
      expect(mock.calls.createExternalSession).toHaveLength(1)
    })
    await screen.findByRole('alert')
    expect(screen.getByRole('alert').textContent).toContain('spawn refused')
    // Still open: the cancel button remains and the error is the ready-phase variant.
    expect(screen.getByRole('button', { name: zh['create.cancel'] })).toBeTruthy()
  })

  it('disables submission without a workspace and shows the hint', async () => {
    const { props } = entryProps({ workspace: undefined })
    render(<HeroExternalSessionEntry {...props} />)
    fireEvent.click(screen.getByRole('button', { name: zh['action.newExternal'] }))
    await screen.findByDisplayValue('/work/current')
    expect(screen.getByText(zh['create.unavailable'])).toBeTruthy()
    expect(screen.getByRole('button', { name: zh['create.submit'] })).toHaveProperty('disabled', true)
  })
})

describe('ExternalSessionBadge config modal', () => {
  function badgeProps(over: Record<string, unknown> = {}) {
    const mock = clientMock()
    return {
      props: {
        sessionId: sid('s-1'),
        client: mock.client,
        workspace: undefined,
        sessions,
        useProjection: projectionProp(externalProjection()),
        reportFailure: () => {},
        t,
        ...over,
      } as unknown as ExternalSessionBadgeProps,
      calls: mock.calls,
    }
  }

  it('opens the modal and applies a config change through the client', async () => {
    const { props, calls } = badgeProps()
    render(<ExternalSessionBadge {...props} />)

    fireEvent.click(screen.getByRole('button', { name: zh['header.openConfig'] }))
    const select = await screen.findByRole('combobox')
    expect((select as HTMLSelectElement).value).toBe('m1')
    fireEvent.change(select, { target: { value: 'm2' } })
    await waitFor(() => {
      expect(calls.setConfigOption).toEqual([{ sessionId: 's-1', optionId: 'model', value: 'm2' }])
    })
  })

  it('surfaces apply failures inside the modal', async () => {
    const mock = clientMock({ setConfig: new Error('harness refused') })
    const { props } = badgeProps({ client: mock.client })
    render(<ExternalSessionBadge {...props} />)
    fireEvent.click(screen.getByRole('button', { name: zh['header.openConfig'] }))
    const select = await screen.findByRole('combobox')
    fireEvent.change(select, { target: { value: 'm2' } })
    await screen.findByRole('alert')
    expect(screen.getByRole('alert').textContent).toContain('harness refused')
  })
})
