/**
 * Chat-node renderers for external-agent records.
 *
 * One component per `external-*` kind declared through the `ChatNodeDataMap`
 * merge in `./nodes.ts`. Every renderer is deliberately honest about
 * provenance: harness-reported text carries the `External` tag, reasoning is
 * labelled as harness-reported, tool cards say the call was executed by the
 * external harness (never by DSH), and terminal content renders as a
 * reference card because the wire carries only a terminal id — no output is
 * fabricated.
 *
 * Replay and live records render identically: both arrive as the same folded
 * node data, and reconnect rides the native event window — no client cache.
 *
 * @module dsh-ear/client/views
 */

import { memo, useMemo } from 'react'
import type { ReactNode } from 'react'
import type {
  PropsLocale,
  PropsRenderFactories,
  PropsRuntime,
  TranslateNS,
} from '@deepseek-ai/dsh-client-ui-slots'
import {
  DiffBlock,
  DisclosureRow,
  IconApiOutlineRegular,
  IconBranchOutlineRegular,
  IconCheckCircleFillRegular,
  IconCheckOutlineRegular,
  IconCodeOutlineRegular,
  IconEditOutlineRegular,
  IconEyeOutlineRegular,
  IconGlobeOutlineRegular,
  IconLoadingOutlineRegular,
  IconPlanOutlineRegular,
  IconSearchOutlineRegular,
  IconSettingsOutlineRegular,
  IconStopFillRegular,
  IconThinkOutlineRegular,
  IconTrashOutlineRegular,
  IconWarningTriangleOutlineRegular,
  JsonTree,
  MarkdownText,
  Tag,
  type DiffBlockLabels,
  type IconProps,
  type JsonTreeLabels,
  type MarkdownLabels,
  type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type {
  ExternalMessageChatData,
  ExternalNoticeChatData,
  ExternalPlanChatData,
  ExternalReasoningChatData,
  ExternalToolChatData,
} from './nodes.ts'
import type { ExternalAgentKey } from './locales.ts'
import { isRecord } from './wire.ts'
import type {
  ObservedToolCall,
  ObservedToolKind,
  ObservedToolStatus,
  OutputContent,
  PlanEntry,
  RuntimeFailure,
  ToolCallContent,
  TurnOutcome,
} from './wire.ts'
import css from './views.module.css'

/** Translate function of this plugin's locale namespace. */
type T = TranslateNS<'external-agent'>

/** Full props of one external chat renderer. */
type NodeProps<
  Kind extends
    'external-message' | 'external-reasoning' | 'external-tool' | 'external-plan' | 'external-notice',
> = PropsRuntime<'conversation.chat.node', Kind> & PropsLocale<'external-agent'> & PropsRenderFactories

/* ------------------------------------------------------------------------ */
/* Shared chrome.                                                            */
/* ------------------------------------------------------------------------ */

/** The `External` provenance tag every node leads with. */
function ExternalTag({ t }: { t: T }) {
  return (
    <Tag tone="info" className={css.tag}>
      {t('node.external')}
    </Tag>
  )
}

/** Node column: meta row + body. */
function NodeFrame({ children }: { children: ReactNode }) {
  return <div className={css.node}>{children}</div>
}

/** Small muted meta row above node bodies. */
function MetaRow({ children }: { children: ReactNode }) {
  return <div className={css.meta}>{children}</div>
}

function useMarkdownLabels(t: T): MarkdownLabels {
  const copy = t('md.copy')
  const copied = t('md.copied')
  const footnotes = t('md.footnotes')
  const codeLabel = t('md.codeLabel')
  const wrap = t('md.wrap')
  const unwrap = t('md.unwrap')
  return useMemo(
    () => ({
      code: {
        copyLabel: copy,
        copiedLabel: copied,
        toolbarLabels: { codeLabel, wrapLabel: wrap, unwrapLabel: unwrap },
      },
      footnotes,
    }),
    [copy, copied, footnotes, codeLabel, wrap, unwrap],
  )
}

function useDiffLabels(t: T): DiffBlockLabels {
  const copy = t('diff.copy')
  const copied = t('diff.copied')
  const collapseAria = t('diff.collapseAria')
  const collapse = t('diff.collapse')
  const codeLabel = t('md.codeLabel')
  const wrap = t('md.wrap')
  const unwrap = t('md.unwrap')
  return useMemo(
    () => ({
      codeLabel,
      wrapLabel: wrap,
      unwrapLabel: unwrap,
      copy,
      copied,
      collapseAria,
      expandAria: (hidden: number) => t('diff.expandAria', { count: hidden }),
      collapse,
      expand: (hidden: number) => t('diff.expand', { count: hidden }),
    }),
    [t, copy, copied, collapseAria, collapse, codeLabel, wrap, unwrap],
  )
}

function useJsonLabels(t: T): JsonTreeLabels {
  const copyValue = t('json.copyValue')
  const copyJson = t('json.copyJson')
  const copyPath = t('json.copyPath')
  const copyPrettyJson = t('json.copyPrettyJson')
  const copyCompactJson = t('json.copyCompactJson')
  const copied = t('json.copied')
  const copyFailed = t('json.copyFailed')
  const collapseNode = t('json.collapseNode')
  const expandNode = t('json.expandNode')
  return useMemo(
    () => ({
      copyValue,
      copyJson,
      copyPath,
      copyPrettyJson,
      copyCompactJson,
      copied,
      copyFailed,
      collapseNode,
      expandNode,
      copyButtonTitle: (action: string) => t('json.copyButtonTitle', { action }),
    }),
    [
      t,
      copyValue,
      copyJson,
      copyPath,
      copyPrettyJson,
      copyCompactJson,
      copied,
      copyFailed,
      collapseNode,
      expandNode,
    ],
  )
}

/* ------------------------------------------------------------------------ */
/* external-message                                                          */
/* ------------------------------------------------------------------------ */

export type ExternalMessageViewProps = NodeProps<'external-message'>

/** Streamed external assistant/user text as Markdown. */
export const ExternalMessageView = memo(function ExternalMessageView({ node, t }: ExternalMessageViewProps) {
  const data: ExternalMessageChatData = node.data
  const labels = useMarkdownLabels(t)
  return (
    <NodeFrame>
      <MetaRow>
        <ExternalTag t={t} />
        <Tag tone="quiet">{data.role === 'user' ? t('node.role.user') : t('node.role.assistant')}</Tag>
        {data.streaming && <span className={css.streaming}>{t('node.streaming')}</span>}
      </MetaRow>
      <MarkdownText text={data.text} streaming={data.streaming} labels={labels} />
    </NodeFrame>
  )
})

/* ------------------------------------------------------------------------ */
/* external-reasoning                                                        */
/* ------------------------------------------------------------------------ */

export type ExternalReasoningViewProps = NodeProps<'external-reasoning'>

/** Harness-reported reasoning, collapsed by default and labelled as such. */
export const ExternalReasoningView = memo(function ExternalReasoningView({
  node,
  t,
  useDisclosure,
}: ExternalReasoningViewProps) {
  const data: ExternalReasoningChatData = node.data
  const labels = useMarkdownLabels(t)
  const { expanded, toggle } = useDisclosure()
  if (data.text.trim() === '') return null
  return (
    <NodeFrame>
      <DisclosureRow
        icon={<IconThinkOutlineRegular size={16} />}
        title={t('node.reasoning')}
        open={expanded}
        expandable
        onToggle={toggle}
        running={data.streaming}
        expandOnRowClick
        collapsedContent={
          <span className={css.hint}>
            {t('node.reasoning.hint')}
            {data.streaming ? ` · ${t('node.streaming')}` : ''}
          </span>
        }
      >
        <div className={css.body}>
          <MarkdownText text={data.text} streaming={data.streaming} labels={labels} variant="compact" />
        </div>
      </DisclosureRow>
    </NodeFrame>
  )
})

/* ------------------------------------------------------------------------ */
/* external-tool                                                             */
/* ------------------------------------------------------------------------ */

export type ExternalToolViewProps = NodeProps<'external-tool'>

const TOOL_KIND_ICON: Record<ObservedToolKind, (props: IconProps) => React.JSX.Element> = {
  read: IconEyeOutlineRegular,
  edit: IconEditOutlineRegular,
  delete: IconTrashOutlineRegular,
  move: IconBranchOutlineRegular,
  search: IconSearchOutlineRegular,
  execute: IconCodeOutlineRegular,
  think: IconThinkOutlineRegular,
  fetch: IconGlobeOutlineRegular,
  'switch-mode': IconSettingsOutlineRegular,
  other: IconApiOutlineRegular,
}

function toolStatusKey(status: ObservedToolStatus): ExternalAgentKey {
  switch (status) {
    case 'pending':
      return 'node.tool.status.pending'
    case 'in-progress':
      return 'node.tool.status.in-progress'
    case 'completed':
      return 'node.tool.status.completed'
    case 'failed':
      return 'node.tool.status.failed'
  }
}

function statusTone(status: ObservedToolStatus): TagTone {
  switch (status) {
    case 'completed':
      return 'success'
    case 'failed':
      return 'danger'
    case 'in-progress':
      return 'info'
    case 'pending':
      return 'warning'
  }
}

/** One OutputContent block inside a tool call's content list. */
function OutputContentView({ content, labels }: { content: OutputContent; labels: MarkdownLabels }) {
  switch (content.type) {
    case 'text':
      return <MarkdownText text={content.text} labels={labels} variant="compact" />
    case 'image': {
      const src =
        content.data !== undefined && content.data !== ''
          ? `data:${content.mimeType};base64,${content.data}`
          : content.uri
      return src !== undefined ? (
        <img className={css.toolImage} src={src} alt={content.uri ?? content.mimeType} />
      ) : (
        <span className={css.hint}>{content.mimeType}</span>
      )
    }
    case 'audio':
      return <span className={css.hint}>audio · {content.mimeType}</span>
    case 'resource-link':
      return /^https?:\/\//i.test(content.uri) ? (
        <a className={css.link} href={content.uri} target="_blank" rel="noreferrer">
          {content.name}
        </a>
      ) : (
        <span className={css.hint}>
          {content.name} · {content.uri}
        </span>
      )
    case 'resource':
      return content.text !== undefined ? (
        <MarkdownText text={content.text} labels={labels} variant="compact" />
      ) : (
        <span className={css.hint}>resource · {content.uri}</span>
      )
  }
}

/** One ToolCallContent entry: nested output, a diff, or a terminal reference. */
function ToolContentView({
  item,
  markdownLabels,
  diffLabels,
  t,
}: {
  item: ToolCallContent
  markdownLabels: MarkdownLabels
  diffLabels: DiffBlockLabels
  t: T
}) {
  switch (item.type) {
    case 'content':
      return <OutputContentView content={item.content} labels={markdownLabels} />
    case 'diff':
      return (
        <DiffBlock
          diffs={[{ path: item.path, oldText: item.oldText ?? null, newText: item.newText }]}
          labels={diffLabels}
        />
      )
    case 'terminal':
      return (
        <div className={css.terminalNote} data-terminal-ref={item.terminalId}>
          <IconCodeOutlineRegular size={14} />
          <span>{t('node.tool.terminal', { id: item.terminalId })}</span>
        </div>
      )
  }
}

/** JsonTree accepts objects/arrays; wrap primitives so raw values still render. */
function jsonTreeData(value: unknown): object | unknown[] {
  return isRecord(value) || Array.isArray(value) ? value : { value }
}

/** Observed tool call: title/kind/status header plus content, locations, raw payloads. */
export const ExternalToolView = memo(function ExternalToolView({
  node,
  t,
  useDisclosure,
  useProjection,
}: ExternalToolViewProps) {
  const data: ExternalToolChatData = node.data
  const call: ObservedToolCall = data.call
  const KindIcon = TOOL_KIND_ICON[call.kind] ?? IconApiOutlineRegular
  const markdownLabels = useMarkdownLabels(t)
  const diffLabels = useDiffLabels(t)
  const jsonLabels = useJsonLabels(t)
  const { expanded, toggle } = useDisclosure()
  const agent = useProjection('externalAgentRuntime', (projection) => projection?.agentDefinitionId)
  const hasDetails =
    call.content.length > 0 ||
    call.locations.length > 0 ||
    call.rawInput !== undefined ||
    call.rawOutput !== undefined
  return (
    <NodeFrame>
      <DisclosureRow
        icon={<KindIcon size={16} />}
        title={call.title}
        open={expanded}
        expandable={hasDetails}
        onToggle={toggle}
        expandOnRowClick
        collapsedContent={
          <span className={css.toolMeta}>
            <Tag tone={statusTone(call.status)}>{t(toolStatusKey(call.status))}</Tag>
            <span className={css.hint}>
              {call.origin === 'contributed-tool'
                ? t('node.tool.contributed')
                : t('node.tool.byHarness', { agent: agent ?? 'external' })}
            </span>
          </span>
        }
      >
        <div className={css.body} data-tool-call={call.id}>
          {call.locations.length > 0 && (
            <div className={css.locations}>
              {call.locations.map((location, index) => (
                <code key={index} className={css.location}>
                  {location.path}
                  {location.line !== undefined ? `:${location.line}` : ''}
                </code>
              ))}
            </div>
          )}
          {call.content.length === 0 && call.rawOutput === undefined && (
            <span className={css.hint}>{t('node.tool.noContent')}</span>
          )}
          {call.content.map((item, index) => (
            <ToolContentView
              key={index}
              item={item}
              markdownLabels={markdownLabels}
              diffLabels={diffLabels}
              t={t}
            />
          ))}
          {call.rawInput !== undefined && (
            <details className={css.raw}>
              <summary>{t('node.tool.rawInput')}</summary>
              <JsonTree
                data={jsonTreeData(call.rawInput)}
                label={t('node.tool.rawInput')}
                labels={jsonLabels}
              />
            </details>
          )}
          {call.rawOutput !== undefined && (
            <details className={css.raw}>
              <summary>{t('node.tool.rawOutput')}</summary>
              <JsonTree
                data={jsonTreeData(call.rawOutput)}
                label={t('node.tool.rawOutput')}
                labels={jsonLabels}
              />
            </details>
          )}
        </div>
      </DisclosureRow>
    </NodeFrame>
  )
})

/* ------------------------------------------------------------------------ */
/* external-plan                                                             */
/* ------------------------------------------------------------------------ */

export type ExternalPlanViewProps = NodeProps<'external-plan'>

function planStatusIcon(status: PlanEntry['status']) {
  switch (status) {
    case 'completed':
      return <IconCheckCircleFillRegular size={14} className={css.planDone} />
    case 'in-progress':
      return <IconLoadingOutlineRegular size={14} className={css.planActive} />
    case 'pending':
      return <IconCheckOutlineRegular size={14} className={css.planPending} />
  }
}

function planStatusKey(status: PlanEntry['status']): ExternalAgentKey {
  switch (status) {
    case 'completed':
      return 'node.plan.status.completed'
    case 'in-progress':
      return 'node.plan.status.in-progress'
    case 'pending':
      return 'node.plan.status.pending'
  }
}

function planPriorityKey(priority: PlanEntry['priority']): ExternalAgentKey {
  switch (priority) {
    case 'high':
      return 'node.plan.priority.high'
    case 'medium':
      return 'node.plan.priority.medium'
    case 'low':
      return 'node.plan.priority.low'
  }
}

/** Latest harness-published plan snapshot. */
export const ExternalPlanView = memo(function ExternalPlanView({
  node,
  t,
  useDisclosure,
}: ExternalPlanViewProps) {
  const data: ExternalPlanChatData = node.data
  const { expanded, toggle } = useDisclosure()
  const completed = data.entries.filter((entry) => entry.status === 'completed').length
  return (
    <NodeFrame>
      <DisclosureRow
        icon={<IconPlanOutlineRegular size={16} />}
        title={t('node.plan.title')}
        open={expanded}
        expandable={data.entries.length > 0}
        onToggle={toggle}
        expandOnRowClick
        collapsedContent={
          <span className={css.hint}>
            {completed}/{data.entries.length}
          </span>
        }
      >
        <ul className={css.planList} data-plan-entries={data.entries.length}>
          {data.entries.map((entry, index) => (
            <li key={index} className={css.planEntry} data-plan-status={entry.status}>
              {planStatusIcon(entry.status)}
              <span className={css.planContent}>{entry.content}</span>
              <Tag tone="quiet">{t(planStatusKey(entry.status))}</Tag>
              <Tag tone="outline">{t(planPriorityKey(entry.priority))}</Tag>
            </li>
          ))}
        </ul>
      </DisclosureRow>
    </NodeFrame>
  )
})

/* ------------------------------------------------------------------------ */
/* external-notice                                                           */
/* ------------------------------------------------------------------------ */

export type ExternalNoticeViewProps = NodeProps<'external-notice'>

type TurnNoticeOutcome = Exclude<TurnOutcome, { readonly kind: 'completed' }>

function turnNoticeText(outcome: TurnNoticeOutcome, t: T): { text: string; failure?: RuntimeFailure } {
  switch (outcome.kind) {
    case 'cancelled':
      return { text: t('node.notice.turn.cancelled') }
    case 'refused':
      return {
        text:
          outcome.reason !== undefined && outcome.reason !== ''
            ? `${t('node.notice.turn.refused')}: ${outcome.reason}`
            : t('node.notice.turn.refused'),
      }
    case 'max-tokens':
      return { text: t('node.notice.turn.maxTokens') }
    case 'max-turn-requests':
      return { text: t('node.notice.turn.maxTurnRequests') }
    case 'failed':
      return { text: `${t('node.notice.turn.failed')}: ${outcome.failure.message}`, failure: outcome.failure }
  }
}

/** Turn-outcome or runtime-failure notice row. */
export const ExternalNoticeView = memo(function ExternalNoticeView({ node, t }: ExternalNoticeViewProps) {
  const data: ExternalNoticeChatData = node.data
  const turn = data.kind === 'turn' ? data : undefined
  const runtime = data.kind === 'runtime' ? data : undefined
  const { text, failure } =
    turn !== undefined
      ? turnNoticeText(turn.outcome, t)
      : {
          text:
            runtime !== undefined && runtime.failure !== undefined
              ? `${t('node.notice.runtime.failed')}: ${runtime.failure.message}`
              : `${t('node.notice.runtime.failed')} (${runtime?.state ?? 'unknown'})`,
          ...(runtime?.failure === undefined ? {} : { failure: runtime.failure }),
        }
  const failed = turn?.outcome.kind === 'failed' || runtime !== undefined
  return (
    <NodeFrame>
      <div
        className={css.notice}
        data-notice-kind={data.kind}
        data-notice-outcome={turn?.outcome.kind ?? runtime?.state}
      >
        {failed ? (
          <IconStopFillRegular size={14} className={css.noticeDanger} />
        ) : (
          <IconWarningTriangleOutlineRegular size={14} className={css.noticeWarn} />
        )}
        <span className={css.noticeText}>{text}</span>
        <ExternalTag t={t} />
        {failure !== undefined && <code className={css.noticeCode}>{failure.code}</code>}
      </div>
    </NodeFrame>
  )
})
