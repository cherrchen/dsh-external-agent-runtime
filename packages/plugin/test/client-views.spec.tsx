/**
 * Server-render smoke tests for the chat-node views (`src/client/views.tsx`).
 *
 * `react-dom/server` runs every component body — hooks included — without a
 * DOM, and the primitives stub renders inspectable HTML, so these specs
 * assert the real emitted markup: provenance tags, streaming hints,
 * tool-call content variants (diff / terminal / raw JSON), plan rows, and
 * turn/runtime notices. Interaction paths (disclosure toggles, selection)
 * belong to the browser E2E lane.
 */

import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ExternalMessageView,
  ExternalNoticeView,
  ExternalPlanView,
  ExternalReasoningView,
  ExternalToolView,
} from '../src/client/views.tsx'
import { zh } from '../src/client/locales.ts'
import type { ExternalAgentKey } from '../src/client/locales.ts'
import type {
  ObservedToolCall,
  OutputContent,
  PlanEntry,
  ToolCallContent,
  TurnOutcome,
} from '../src/client/wire.ts'
import type {
  ExternalMessageChatData,
  ExternalNoticeChatData,
  ExternalPlanChatData,
  ExternalReasoningChatData,
  ExternalToolChatData,
} from '../src/client/nodes.ts'

/** Locale `t` backed by the real zh dictionary with `{var}` interpolation. */
const t = (key: string, vars?: Record<string, unknown>): string => {
  let text = zh[key as ExternalAgentKey] ?? key
  if (vars !== undefined) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${name}}`, String(value))
    }
  }
  return text
}

interface ViewProps {
  readonly node: { readonly data: unknown }
  readonly t: typeof t
  readonly useDisclosure: () => { readonly expanded: boolean; readonly toggle: () => void }
  readonly useProjection: (key: string, selector?: (value: unknown) => unknown) => unknown
}

function viewProps(data: unknown, options: { expanded?: boolean; projection?: unknown } = {}): ViewProps {
  const projection = options.projection
  return {
    node: { data },
    t,
    useDisclosure: () => ({ expanded: options.expanded ?? true, toggle: () => {} }),
    useProjection: (_key, selector) => (selector === undefined ? projection : selector(projection)),
  }
}

const render = (component: unknown, props: ViewProps): string =>
  renderToStaticMarkup(createElement(component as never, props as never))

const messageData = (over: Partial<ExternalMessageChatData> = {}): ExternalMessageChatData => ({
  text: 'Hello **world**',
  role: 'assistant',
  streaming: false,
  time: 1,
  ...over,
})

const toolCall = (over: Partial<ObservedToolCall> = {}): ObservedToolCall => ({
  id: 'call-1' as ObservedToolCall['id'],
  title: 'Edit src/a.ts',
  kind: 'edit',
  status: 'completed',
  origin: 'harness-native',
  content: [],
  locations: [],
  ...over,
})

const planEntry = (over: Partial<PlanEntry> = {}): PlanEntry => ({
  content: 'do the thing',
  priority: 'high',
  status: 'pending',
  ...over,
})

describe('ExternalMessageView', () => {
  it('renders provenance, role, streaming hint, and markdown source', () => {
    const html = render(ExternalMessageView, viewProps(messageData({ streaming: true })))
    expect(html).toContain('Hello **world**')
    expect(html).toContain('data-tone="info"') // External tag
    expect(html).toContain(zh['node.role.assistant'])
    expect(html).toContain(zh['node.streaming'])
    expect(html).toContain('data-streaming="true"')
  })

  it('renders the user role without the streaming hint', () => {
    const html = render(ExternalMessageView, viewProps(messageData({ role: 'user' })))
    expect(html).toContain(zh['node.role.user'])
    expect(html).not.toContain(zh['node.streaming'])
  })
})

describe('ExternalReasoningView', () => {
  const data = (over: Partial<ExternalReasoningChatData> = {}): ExternalReasoningChatData => ({
    text: 'thinking…',
    streaming: false,
    time: 1,
    ...over,
  })

  it('renders the labelled reasoning row while collapsed', () => {
    const html = render(ExternalReasoningView, viewProps(data(), { expanded: false }))
    expect(html).toContain(`data-title="${zh['node.reasoning']}"`)
    expect(html).toContain(zh['node.reasoning.hint'])
    expect(html).not.toContain('thinking…')
  })

  it('renders the reasoning body while expanded and returns null when empty', () => {
    const html = render(ExternalReasoningView, viewProps(data(), { expanded: true }))
    expect(html).toContain('thinking…')
    expect(render(ExternalReasoningView, viewProps(data({ text: '   ' })))).toBe('')
  })
})

describe('ExternalToolView', () => {
  const data = (call: ObservedToolCall): ExternalToolChatData => ({ call, time: 1 })

  it('renders title, status, harness attribution, locations, and content', () => {
    const call = toolCall({
      locations: [{ path: 'src/a.ts', line: 12 }],
      content: [
        { type: 'diff', path: 'src/a.ts', oldText: 'a', newText: 'b' },
        { type: 'terminal', terminalId: 'term-9' },
      ],
      rawInput: { cmd: 'ls' },
      rawOutput: 'done',
    })
    // Collapsed: the meta row carries status + harness attribution.
    const collapsed = render(
      ExternalToolView,
      viewProps(data(call), { expanded: false, projection: { agentDefinitionId: 'agent-x' } }),
    )
    expect(collapsed).toContain('Edit src/a.ts')
    expect(collapsed).toContain(zh['node.tool.status.completed'])
    expect(collapsed).toContain(zh['node.tool.byHarness'].replace('{agent}', 'agent-x'))
    // Expanded: call id marker, locations, content blocks, and raw payloads.
    const html = render(
      ExternalToolView,
      viewProps(data(call), { projection: { agentDefinitionId: 'agent-x' } }),
    )
    expect(html).toContain('data-tool-call="call-1"')
    expect(html).toContain('src/a.ts:12')
    expect(html).toContain('data-diff-path="src/a.ts"')
    expect(html).toContain('data-terminal-ref="term-9"')
    expect(html).toContain(zh['node.tool.rawInput'])
    expect(html).toContain(zh['node.tool.rawOutput'])
  })

  it('renders contributed-tool origin and the empty-content hint', () => {
    const call = toolCall({
      origin: 'contributed-tool',
      status: 'failed',
    })
    const collapsed = render(ExternalToolView, viewProps(data(call), { expanded: false }))
    expect(collapsed).toContain(zh['node.tool.contributed'])
    expect(collapsed).toContain(zh['node.tool.status.failed'])
    const html = render(ExternalToolView, viewProps(data(call)))
    expect(html).toContain(zh['node.tool.noContent'])
  })

  it('renders every output content variant', () => {
    const contents: readonly OutputContent[] = [
      { type: 'text', text: 'text body' },
      { type: 'image', mimeType: 'image/png', data: 'aGk=' },
      { type: 'image', mimeType: 'image/png', uri: 'https://x/img.png' },
      { type: 'image', mimeType: 'image/png' },
      { type: 'audio', mimeType: 'audio/wav', data: 'UklGRg==' },
      { type: 'resource-link', uri: 'https://example.com', name: 'Example' },
      { type: 'resource-link', uri: 'file:///etc/hosts', name: 'Hosts' },
      { type: 'resource', uri: 'res://1', text: 'resource text' },
      { type: 'resource', uri: 'res://2' },
    ]
    const call = toolCall({
      content: contents.map((content): ToolCallContent => ({ type: 'content', content })),
    })
    const html = render(ExternalToolView, viewProps(data(call)))
    expect(html).toContain('text body')
    expect(html).toContain('data:image/png;base64,aGk=')
    expect(html).toContain('https://x/img.png')
    expect(html).toContain('image/png') // bare mimeType hint
    expect(html).toContain('audio · audio/wav')
    expect(html).toContain('>Example</a>')
    expect(html).toContain('Hosts')
    expect(html).toContain('resource text')
    expect(html).toContain('resource · res://2')
  })

  it('wraps primitive raw values for JsonTree', () => {
    const html = render(ExternalToolView, viewProps(data(toolCall({ rawOutput: 42 }))))
    expect(html).toContain('&quot;value&quot;:42')
  })
})

describe('ExternalPlanView', () => {
  const data = (entries: readonly PlanEntry[]): ExternalPlanChatData => ({ entries, time: 1, turnId: 't1' })

  it('renders the plan title, progress, and every status/priority row', () => {
    const entries = [
      planEntry({ status: 'completed', priority: 'low', content: 'done item' }),
      planEntry({ status: 'in-progress', priority: 'medium', content: 'active item' }),
      planEntry({ status: 'pending', priority: 'high', content: 'todo item' }),
    ]
    const collapsed = render(ExternalPlanView, viewProps(data(entries), { expanded: false }))
    expect(collapsed).toContain(`data-title="${zh['node.plan.title']}"`)
    expect(collapsed).toContain('1/3')
    const html = render(ExternalPlanView, viewProps(data(entries)))
    expect(html).toContain('data-plan-entries="3"')
    for (const content of ['done item', 'active item', 'todo item']) expect(html).toContain(content)
    expect(html).toContain(zh['node.plan.status.completed'])
    expect(html).toContain(zh['node.plan.status.in-progress'])
    expect(html).toContain(zh['node.plan.status.pending'])
    expect(html).toContain(zh['node.plan.priority.high'])
  })

  it('renders an empty plan without entries', () => {
    const collapsed = render(ExternalPlanView, viewProps(data([]), { expanded: false }))
    expect(collapsed).toContain('0/0')
    const html = render(ExternalPlanView, viewProps(data([])))
    expect(html).toContain('data-plan-entries="0"')
  })
})

describe('ExternalNoticeView', () => {
  const turn = (outcome: Exclude<TurnOutcome, { readonly kind: 'completed' }>): ExternalNoticeChatData => ({
    kind: 'turn',
    turnId: 't1',
    outcome,
    time: 1,
  })

  it('renders cancelled, refused (with and without reason), and limit outcomes', () => {
    expect(render(ExternalNoticeView, viewProps(turn({ kind: 'cancelled' })))).toContain(
      zh['node.notice.turn.cancelled'],
    )
    expect(render(ExternalNoticeView, viewProps(turn({ kind: 'refused' })))).toContain(
      zh['node.notice.turn.refused'],
    )
    const refused = render(ExternalNoticeView, viewProps(turn({ kind: 'refused', reason: 'policy' })))
    expect(refused).toContain('policy')
    expect(render(ExternalNoticeView, viewProps(turn({ kind: 'max-tokens' })))).toContain(
      zh['node.notice.turn.maxTokens'],
    )
    expect(render(ExternalNoticeView, viewProps(turn({ kind: 'max-turn-requests' })))).toContain(
      zh['node.notice.turn.maxTurnRequests'],
    )
  })

  it('renders failed turn and runtime notices with failure codes', () => {
    const failedTurn = render(
      ExternalNoticeView,
      viewProps(
        turn({
          kind: 'failed',
          failure: { code: 'RUNTIME_FAILED', message: 'boom' },
        }),
      ),
    )
    expect(failedTurn).toContain(zh['node.notice.turn.failed'])
    expect(failedTurn).toContain('boom')
    expect(failedTurn).toContain('RUNTIME_FAILED')

    const runtime: ExternalNoticeChatData = {
      kind: 'runtime',
      state: 'failed',
      failure: { code: 'RUNTIME_FAILED', message: 'dead' },
      time: 1,
    }
    const html = render(ExternalNoticeView, viewProps(runtime))
    expect(html).toContain(zh['node.notice.runtime.failed'])
    expect(html).toContain('RUNTIME_FAILED')
    expect(html).toContain('data-notice-kind="runtime"')

    const noFailure: ExternalNoticeChatData = { kind: 'runtime', state: 'detached', time: 1 }
    const bare = render(ExternalNoticeView, viewProps(noFailure))
    expect(bare).toContain('detached')
    expect(bare).not.toContain('data-notice-outcome="failed"')
  })
})
