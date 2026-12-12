/**
 * Slot surfaces for the external-agent client half.
 *
 * Everything here is a public slot contribution — no private APIs, no
 * fabricated native state:
 *
 * - `ExternalSessionBadge` (`conversation.session.header.actions`): the
 *   `External` provenance tag, the agent definition id, the runtime state,
 *   and the gear that opens the runtime config modal. Renders nothing for
 *   native sessions.
 * - `ExternalConfigModal`: the runtime-owned config options (model/mode/
 *   effort as the harness reports them) grouped by category. Values come
 *   from the `externalAgentRuntime` session projection; writes go through
 *   the `externalAgentRuntime` Remote namespace. The native model picker is
 *   deliberately untouched — it cannot and must not override runtime config.
 * - `ExternalRuntimeDock` (`conversation.input.dock`): the inline notice
 *   that the native model picker does not apply to external sessions, plus
 *   a Settings button opening the same config modal — the header badge is
 *   hidden while a Session is blank (native chrome rule), so the dock is
 *   the always-available config entry.
 * - `HeroExternalSessionEntry` / `SidebarExternalSessionEntry`: the
 *   "New external session" affordances (`conversation.hero.options`,
 *   `sidebar.footer.action`) opening the create dialog.
 *
 * @module dsh-ear/client/surfaces
 */

import { useEffect, useMemo, useState } from 'react'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { UiWorkspace } from '@deepseek-ai/dsh-client-ui-workspace/client'
// Type-only: the SlotMap merges for the slot keys this file registers against.
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { InjectFace, PropsLocale, PropsRuntime, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import {
  Button,
  IconApiOutlineRegular,
  IconFolderOpenOutlineRegular,
  IconPlusOutlineRegular,
  IconSettingsOutlineRegular,
  Input,
  Modal,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ExternalAgentRuntimeClient } from './rpc.ts'
import type { AgentDefinition, ConfigOption } from './wire.ts'
import { externalProjectionOf, runtimeStateKey } from './projection.ts'
import { defaultCwdOf, describeError, groupConfigOptions, stateTone } from './surface-utils.ts'
import css from './surfaces.module.css'

/** Translate function of this plugin's locale namespace. */
type T = TranslateNS<'external-agent'>

/**
 * Registrant business face shared by every surface entry: the typed Remote
 * client, the workspace navigation capability (absent in compositions
 * without the workspace UI), and the Session Controller for default cwd
 * resolution. Session-scoped and root-scoped inject factories both return
 * this same face — none of it is session-bound.
 */
export interface ExternalAgentInjected {
  readonly client: ExternalAgentRuntimeClient
  readonly workspace: UiWorkspace | undefined
  readonly sessions: ISessions
}

/* ------------------------------------------------------------------------ */
/* Shared helpers.                                                            */
/* ------------------------------------------------------------------------ */

/* ------------------------------------------------------------------------ */
/* ExternalConfigModal — runtime-owned config options.                        */
/* ------------------------------------------------------------------------ */

interface ExternalConfigModalProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly sessionId: SessionId
  readonly options: readonly ConfigOption[]
  readonly client: ExternalAgentRuntimeClient
  readonly t: T
}

/**
 * Runtime config editor. The option list is the session projection's — the
 * host folds `config.updated` records into it, so every successful write
 * re-renders this modal with the harness's own refreshed values.
 */
function ExternalConfigModal({ open, onClose, sessionId, options, client, t }: ExternalConfigModalProps) {
  const [pendingId, setPendingId] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const groups = useMemo(() => groupConfigOptions(options), [options])

  const apply = async (option: ConfigOption, value: string): Promise<void> => {
    if (value === option.currentValue || pendingId !== undefined) return
    setPendingId(option.id)
    setError(undefined)
    try {
      await client.setConfigOption(sessionId, option.id, value)
    } catch (cause) {
      setError(t('config.applyError', { message: describeError(cause) }))
    } finally {
      setPendingId(undefined)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t('config.title')} closeLabel={t('config.close')}>
      {groups.length === 0 && <p className={css.muted}>{t('config.empty')}</p>}
      {groups.map((group) => (
        <section key={group.key} className={css.configGroup}>
          <h3 className={css.configGroupTitle}>{t(group.key)}</h3>
          {group.options.map((option) => (
            <label key={option.id} className={css.configRow}>
              <span className={css.configName}>
                {option.name}
                {option.description !== undefined && option.description !== '' && (
                  <span className={css.configHint}>{option.description}</span>
                )}
              </span>
              <select
                className={css.configSelect}
                value={option.currentValue}
                disabled={pendingId !== undefined}
                onChange={(event) => {
                  void apply(option, event.target.value)
                }}
              >
                {option.values.map((value) => (
                  <option key={value.value} value={value.value}>
                    {value.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </section>
      ))}
      {error !== undefined && (
        <p className={css.error} role="alert">
          {error}
        </p>
      )}
    </Modal>
  )
}

/* ------------------------------------------------------------------------ */
/* ExternalSessionBadge — header actions entry.                               */
/* ------------------------------------------------------------------------ */

export type ExternalSessionBadgeProps = PropsRuntime<'conversation.session.header.actions'> &
  InjectFace<ExternalAgentInjected> &
  PropsLocale<'external-agent'>

/**
 * External-session badge for the session header: provenance tag, agent id,
 * runtime state, and the config gear. Returns null for native sessions —
 * the projection's `isExternal` marker is the only authority.
 */
export function ExternalSessionBadge({ sessionId, useProjection, client, t }: ExternalSessionBadgeProps) {
  const projection = useProjection('externalAgentRuntime')
  const external = externalProjectionOf(projection)
  const [configOpen, setConfigOpen] = useState(false)
  if (external === undefined) return null
  const state = external.runtimeState
  return (
    <span className={css.badge} data-external-session-badge>
      <Tag tone="info" className={css.tag}>
        {t('node.external')}
      </Tag>
      {external.agentDefinitionId !== undefined && external.agentDefinitionId !== '' && (
        <span className={css.agentId}>{external.agentDefinitionId}</span>
      )}
      {state !== undefined && (
        <Tag tone={stateTone(state)} className={css.tag}>
          {t(runtimeStateKey(state))}
        </Tag>
      )}
      <Button
        variant="ghost"
        size="sm"
        icon={<IconSettingsOutlineRegular size={14} />}
        aria-label={t('header.openConfig')}
        title={t('header.config')}
        onClick={() => {
          setConfigOpen(true)
        }}
      />
      <ExternalConfigModal
        open={configOpen}
        onClose={() => {
          setConfigOpen(false)
        }}
        sessionId={sessionId}
        options={external.configOptions}
        client={client}
        t={t}
      />
    </span>
  )
}

/* ------------------------------------------------------------------------ */
/* ExternalRuntimeDock — composer dock notice.                                */
/* ------------------------------------------------------------------------ */

export type ExternalRuntimeDockProps = PropsRuntime<'conversation.input.dock'> &
  InjectFace<ExternalAgentInjected> &
  PropsLocale<'external-agent'>

/**
 * Full-width notice above the composer for external sessions: the native
 * model picker does not apply, and the Settings button opens the runtime
 * config modal. The header badge hides with the rest of the header chrome
 * while a Session is blank, so this dock entry is the config surface that
 * stays reachable before the first turn. Renders nothing for native
 * sessions.
 */
export function ExternalRuntimeDock({ sessionId, useProjection, client, t }: ExternalRuntimeDockProps) {
  const projection = useProjection('externalAgentRuntime')
  const external = externalProjectionOf(projection)
  const [configOpen, setConfigOpen] = useState(false)
  if (external === undefined) return null
  const agent = external.agentDefinitionId ?? ''
  return (
    <div className={css.dockNotice} data-external-runtime-notice>
      <IconApiOutlineRegular size={14} />
      <span className={css.dockText}>{t('dock.notice', { agent })}</span>
      <Button
        variant="ghost"
        size="sm"
        className={css.dockSettings}
        icon={<IconSettingsOutlineRegular size={14} />}
        aria-label={t('header.openConfig')}
        title={t('header.config')}
        onClick={() => {
          setConfigOpen(true)
        }}
      >
        {t('dock.settings')}
      </Button>
      <ExternalConfigModal
        open={configOpen}
        onClose={() => {
          setConfigOpen(false)
        }}
        sessionId={sessionId}
        options={external.configOptions}
        client={client}
        t={t}
      />
    </div>
  )
}

/* ------------------------------------------------------------------------ */
/* Create dialog — shared by the hero and sidebar entries.                    */
/* ------------------------------------------------------------------------ */

type CreatePhase = 'loading' | 'ready' | 'error'

interface ExternalSessionCreateDialogProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly client: ExternalAgentRuntimeClient
  readonly workspace: UiWorkspace | undefined
  readonly sessions: ISessions
  readonly currentSessionId: SessionId | undefined
  readonly t: T
}

/**
 * "New external session" dialog: pick a configured agent and a working
 * directory, then create the DSH session bound to that agent and open it.
 * The host owns the binding transaction; this dialog only calls the Remote
 * namespace and navigates through `uiWorkspace`.
 */
function ExternalSessionCreateDialog({
  open,
  onClose,
  client,
  workspace,
  sessions,
  currentSessionId,
  t,
}: ExternalSessionCreateDialogProps) {
  const [phase, setPhase] = useState<CreatePhase>('loading')
  const [agents, setAgents] = useState<readonly AgentDefinition[]>([])
  const [agentId, setAgentId] = useState('')
  const [cwd, setCwd] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  // Load the roster and seed the cwd each time the dialog opens. The cleanup
  // flag keeps a late RPC resolution from writing into a closed dialog.
  useEffect(() => {
    if (!open) return
    let cancelled = false
    setPhase('loading')
    setError(undefined)
    setBusy(false)
    setAgents([])
    setAgentId('')
    setCwd(defaultCwdOf(sessions, currentSessionId))
    client.listAgents().then(
      (list) => {
        if (cancelled) return
        setAgents(list)
        setAgentId(list[0]?.id ?? '')
        setPhase('ready')
      },
      (cause) => {
        if (cancelled) return
        setError(describeError(cause))
        setPhase('error')
      },
    )
    return () => {
      cancelled = true
    }
  }, [open, client, sessions, currentSessionId])

  const browse = async (): Promise<void> => {
    if (workspace === undefined) return
    try {
      const picked = await workspace.pickDirectory()
      if (picked !== null) setCwd(picked)
    } catch (cause) {
      setError(describeError(cause))
    }
  }

  const submit = async (): Promise<void> => {
    const trimmed = cwd.trim()
    if (agentId === '' || trimmed === '' || busy || workspace === undefined) return
    setBusy(true)
    setError(undefined)
    try {
      const sessionId = await client.createExternalSession(agentId, trimmed)
      workspace.openSession(sessionId as SessionId)
      onClose()
    } catch (cause) {
      setError(describeError(cause))
      setBusy(false)
    }
  }

  const canSubmit =
    phase === 'ready' && agentId !== '' && cwd.trim() !== '' && !busy && workspace !== undefined

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('create.title')}
      closeLabel={t('create.cancel')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('create.cancel')}
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              void submit()
            }}
            disabled={!canSubmit}
          >
            {busy ? t('create.loading') : t('create.submit')}
          </Button>
        </>
      }
    >
      {phase === 'loading' && <p className={css.muted}>{t('create.loading')}</p>}
      {phase === 'ready' && agents.length === 0 && <p className={css.muted}>{t('create.noAgents')}</p>}
      {phase === 'ready' && agents.length > 0 && (
        <div className={css.dialogBody}>
          <label className={css.dialogRow}>
            <span className={css.dialogLabel}>{t('create.agent')}</span>
            <select
              className={css.dialogSelect}
              value={agentId}
              onChange={(event) => {
                setAgentId(event.target.value)
              }}
            >
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.displayName === agent.id ? agent.id : `${agent.displayName} (${agent.id})`}
                </option>
              ))}
            </select>
          </label>
          <label className={css.dialogRow}>
            <span className={css.dialogLabel}>{t('create.cwd')}</span>
            <span className={css.cwdField}>
              <Input
                value={cwd}
                placeholder="/path/to/workspace"
                onChange={(event) => {
                  setCwd(event.target.value)
                }}
              />
              {workspace !== undefined && (
                <Button
                  variant="outline"
                  size="sm"
                  icon={<IconFolderOpenOutlineRegular size={14} />}
                  aria-label={t('create.browse')}
                  title={t('create.browse')}
                  onClick={() => {
                    void browse()
                  }}
                  disabled={busy}
                />
              )}
            </span>
          </label>
          {workspace === undefined && <p className={css.muted}>{t('create.unavailable')}</p>}
        </div>
      )}
      {phase === 'error' && (
        <p className={css.error} role="alert">
          {t('create.error', { message: error ?? '' })}
        </p>
      )}
      {phase === 'ready' && error !== undefined && (
        <p className={css.error} role="alert">
          {t('create.error', { message: error })}
        </p>
      )}
    </Modal>
  )
}

/** Entry button + dialog state shared by the hero and sidebar surfaces. */
function ExternalSessionCreateEntry({
  client,
  workspace,
  sessions,
  currentSessionId,
  wide,
  t,
}: ExternalAgentInjected & {
  readonly currentSessionId: SessionId | undefined
  readonly wide: boolean
  readonly t: T
}) {
  const [open, setOpen] = useState(false)
  const button = wide ? (
    <Button
      variant="ghost"
      size="sm"
      icon={<IconPlusOutlineRegular size={14} />}
      onClick={() => {
        setOpen(true)
      }}
    >
      {t('action.newExternal')}
    </Button>
  ) : (
    <Button
      variant="ghost"
      size="sm"
      icon={<IconPlusOutlineRegular size={14} />}
      aria-label={t('action.newExternal')}
      title={t('action.newExternal')}
      onClick={() => {
        setOpen(true)
      }}
    />
  )
  return (
    <>
      {button}
      <ExternalSessionCreateDialog
        open={open}
        onClose={() => {
          setOpen(false)
        }}
        client={client}
        workspace={workspace}
        sessions={sessions}
        currentSessionId={currentSessionId}
        t={t}
      />
    </>
  )
}

/* ------------------------------------------------------------------------ */
/* Slot entries.                                                              */
/* ------------------------------------------------------------------------ */

export type HeroExternalSessionEntryProps = PropsRuntime<'conversation.hero.options'> &
  InjectFace<ExternalAgentInjected> &
  PropsLocale<'external-agent'>

/** "New external session" compact option in the blank-session hero row. */
export function HeroExternalSessionEntry(props: HeroExternalSessionEntryProps) {
  const { client, workspace, sessions, sessionId, t } = props
  return (
    <ExternalSessionCreateEntry
      client={client}
      workspace={workspace}
      sessions={sessions}
      currentSessionId={sessionId}
      wide
      t={t}
    />
  )
}

export type SidebarExternalSessionEntryProps = PropsRuntime<'sidebar.footer.action'> &
  InjectFace<ExternalAgentInjected> &
  PropsLocale<'external-agent'>

/** "New external session" action at the sidebar foot (wide row or rail icon). */
export function SidebarExternalSessionEntry(props: SidebarExternalSessionEntryProps) {
  const { client, workspace, sessions, wide, t } = props
  return (
    <ExternalSessionCreateEntry
      client={client}
      workspace={workspace}
      sessions={sessions}
      currentSessionId={undefined}
      wide={wide}
      t={t}
    />
  )
}
