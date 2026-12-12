/**
 * Configuration projection: ACP `SessionConfigOption[]` and legacy
 * `SessionModeState` → framework `ConfigOption[]`.
 *
 * ACP select options may be grouped; groups are flattened into the flat
 * `values` list (`value` ids stay unique per ACP's own contract).
 *
 * @module @dsh-ear/adapter-acp/projection/config-options
 */

import type { SessionConfigOption, SessionModeState } from '@agentclientprotocol/sdk'
import type { ConfigOption } from '@dsh-ear/contracts'

/** Synthetic option id exposing legacy ACP `modes` through `setConfigOption`. */
export const ACP_MODE_OPTION_ID = 'acp.mode'

interface SelectValue {
  value: string
  name: string
  description?: string
}

function flattenSelectOptions(option: Extract<SessionConfigOption, { type: 'select' }>): SelectValue[] {
  const values: SelectValue[] = []
  for (const entry of option.options) {
    if ('options' in entry) {
      for (const inner of entry.options) {
        values.push({
          value: inner.value,
          name: inner.name,
          ...(inner.description === undefined || inner.description === null
            ? {}
            : { description: inner.description }),
        })
      }
    } else {
      values.push({
        value: entry.value,
        name: entry.name,
        ...(entry.description === undefined || entry.description === null
          ? {}
          : { description: entry.description }),
      })
    }
  }
  return values
}

function toConfigOption(option: SessionConfigOption): ConfigOption {
  const base = {
    id: option.id,
    name: option.name,
    ...(option.description === undefined || option.description === null
      ? {}
      : { description: option.description }),
    ...(option.category === undefined || option.category === null ? {} : { category: option.category }),
  }
  if (option.type === 'boolean') {
    const current = option.currentValue ? 'true' : 'false'
    return {
      ...base,
      currentValue: current,
      values: [
        { value: 'true', name: 'true' },
        { value: 'false', name: 'false' },
      ],
    }
  }
  return {
    ...base,
    currentValue: option.currentValue,
    values: flattenSelectOptions(option),
  }
}

/** ACP config options → contract `ConfigOption[]`. */
export function toConfigOptions(options: readonly SessionConfigOption[] | null | undefined): ConfigOption[] {
  if (options === null || options === undefined) return []
  return options.map(toConfigOption)
}

/**
 * Legacy ACP `modes` surfaced as ONE synthetic select option so
 * `setConfigOption('acp.mode', modeId)` maps onto `session/set_mode`.
 * Returns an empty list when the session has no modes.
 */
export function modeConfigOption(modes: SessionModeState | null | undefined): ConfigOption[] {
  if (modes === null || modes === undefined) return []
  return [
    {
      id: ACP_MODE_OPTION_ID,
      name: 'Mode',
      category: 'mode',
      currentValue: modes.currentModeId,
      values: modes.availableModes.map((mode) => ({
        value: mode.id,
        name: mode.name,
        ...(mode.description === undefined || mode.description === null
          ? {}
          : { description: mode.description }),
      })),
    },
  ]
}

/** Merge config options and the synthetic mode option, mode last. */
export function sessionConfigOptions(
  configOptions: readonly SessionConfigOption[] | null | undefined,
  modes: SessionModeState | null | undefined,
): ConfigOption[] {
  return [...toConfigOptions(configOptions), ...modeConfigOption(modes)]
}

/**
 * Whether a session response advertised runtime-owned configuration: either
 * real `configOptions` or legacy `modes`.
 */
export function hasSessionConfiguration(
  configOptions: readonly SessionConfigOption[] | null | undefined,
  modes: SessionModeState | null | undefined,
): boolean {
  return (configOptions?.length ?? 0) > 0 || (modes?.availableModes.length ?? 0) > 0
}
