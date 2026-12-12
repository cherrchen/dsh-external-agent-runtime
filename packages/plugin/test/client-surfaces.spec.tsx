/**
 * Server-render smoke tests for the slot surfaces (`src/client/surfaces.tsx`).
 *
 * `react-dom/server` executes every component body — including the config
 * modal's group mapping and the create dialog's JSX — without a DOM; the
 * primitives stub renders inspectable HTML. These specs assert the emitted
 * markup for external vs native sessions. Effect-driven paths (agent roster
 * loading, directory browse, config apply, session creation) belong to the
 * browser E2E lane.
 */

import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { UiWorkspace } from '@deepseek-ai/dsh-client-ui-workspace/client'
import {
  ExternalRuntimeDock,
  ExternalSessionBadge,
  HeroExternalSessionEntry,
  SidebarExternalSessionEntry,
} from '../src/client/surfaces.tsx'
import type { ExternalAgentRuntimeClient } from '../src/client/rpc.ts'
import { zh } from '../src/client/locales.ts'
import type { ConfigOption, ExternalAgentRuntimeProjection } from '../src/client/wire.ts'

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

const effortOption: ConfigOption = {
  id: 'effort',
  name: 'Effort',
  category: 'effort',
  currentValue: 'low',
  values: [{ value: 'low', name: 'Low' }],
}

const externalProjection = (
  over: Partial<ExternalAgentRuntimeProjection> = {},
): ExternalAgentRuntimeProjection =>
  ({
    isExternal: true,
    agentDefinitionId: 'def-1',
    runtimeState: 'running',
    configOptions: [modelOption, effortOption],
    commands: [],
    pendingPermissions: [],
    pendingApprovals: [],
    ...over,
  }) as ExternalAgentRuntimeProjection

const client = {} as ExternalAgentRuntimeClient

const workspace = {
  pickDirectory: async () => '/picked/dir',
  openSession: () => {},
} as unknown as UiWorkspace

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

interface SurfaceProps {
  readonly sessionId?: SessionId
  readonly wide?: boolean
  readonly client: ExternalAgentRuntimeClient
  readonly workspace: UiWorkspace | undefined
  readonly sessions: ISessions
  readonly useProjection: (key: string, selector?: (value: unknown) => unknown) => unknown
  readonly t: typeof t
}

function surfaceProps(projection: unknown, over: Partial<SurfaceProps> = {}): SurfaceProps {
  return {
    sessionId: sid('s-1'),
    wide: false,
    client,
    workspace,
    sessions,
    useProjection: (_key, selector) => (selector === undefined ? projection : selector(projection)),
    t,
    ...over,
  }
}

const render = (component: unknown, props: SurfaceProps): string =>
  renderToStaticMarkup(createElement(component as never, props as never))

describe('ExternalRuntimeDock', () => {
  it('renders the native-picker notice and settings entry for external sessions', () => {
    const html = render(ExternalRuntimeDock, surfaceProps(externalProjection()))
    expect(html).toContain('data-external-runtime-notice')
    expect(html).toContain(zh['dock.notice'].replace('{agent}', 'def-1'))
    expect(html).toContain(zh['dock.settings'])
    expect(html).toContain(zh['header.openConfig'])
  })

  it('renders nothing for native sessions or absent projections', () => {
    expect(render(ExternalRuntimeDock, surfaceProps(undefined))).toBe('')
    expect(render(ExternalRuntimeDock, surfaceProps({ isExternal: false }))).toBe('')
  })
})

describe('ExternalSessionBadge', () => {
  it('renders agent id, runtime state, and the config entry for external sessions', () => {
    const html = render(ExternalSessionBadge, surfaceProps(externalProjection()))
    expect(html).toContain('data-external-session-badge')
    expect(html).toContain('def-1')
    expect(html).toContain(zh['status.running'])
    expect(html).toContain(zh['header.openConfig'])
  })

  it('renders nothing for native sessions', () => {
    expect(render(ExternalSessionBadge, surfaceProps(undefined))).toBe('')
  })
})

describe('session creation entries', () => {
  it('hero entry renders the wide labelled button', () => {
    const html = render(HeroExternalSessionEntry, surfaceProps(undefined, { sessionId: sid('s-1') }))
    expect(html).toContain(zh['action.newExternal'])
    expect(html).toContain('data-stub="Button"')
  })

  it('sidebar entry renders wide or rail-icon variants', () => {
    const wide = render(SidebarExternalSessionEntry, surfaceProps(undefined, { wide: true }))
    expect(wide).toContain(zh['action.newExternal'])
    const rail = render(SidebarExternalSessionEntry, surfaceProps(undefined, { wide: false }))
    expect(rail).toContain(zh['action.newExternal']) // aria-label/title carry the text
    expect(rail).toContain('data-icon="plus"')
  })

  it('the closed create dialog still evaluates its loading shell', () => {
    // Modal renders null while closed, but every JSX branch up to it ran.
    const html = render(HeroExternalSessionEntry, surfaceProps(undefined))
    expect(html).toContain('data-stub="Button"')
  })
})
