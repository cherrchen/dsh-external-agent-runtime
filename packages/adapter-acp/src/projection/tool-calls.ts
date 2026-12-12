/**
 * Tool-call projection state: merges ACP `tool_call` / `tool_call_update`
 * notifications into one current {@link ObservedToolCall} snapshot per
 * `toolCallId`. `tool_call_update` semantics are "only changed fields are
 * included", so absent fields keep their previous values.
 *
 * @module @dsh-ear/adapter-acp/projection/tool-calls
 */

import type { ToolCall, ToolCallUpdate, ToolKind } from '@agentclientprotocol/sdk'
import type {
  JsonValue,
  ObservedToolCall,
  ObservedToolCallId,
  ObservedToolKind,
  ObservedToolStatus,
} from '@dsh-ear/contracts'
import { brandId } from '@dsh-ear/contracts'
import { toolCallContentsToContract } from '../protocol/content.ts'

const TOOL_KIND_MAP: Record<ToolKind, ObservedToolKind> = {
  read: 'read',
  edit: 'edit',
  delete: 'delete',
  move: 'move',
  search: 'search',
  execute: 'execute',
  think: 'think',
  fetch: 'fetch',
  switch_mode: 'switch-mode',
  other: 'other',
}

const STATUS_MAP: Record<string, ObservedToolStatus> = {
  pending: 'pending',
  in_progress: 'in-progress',
  completed: 'completed',
  failed: 'failed',
}

interface MutableCall {
  id: ObservedToolCallId
  title: string
  kind: ObservedToolKind
  status: ObservedToolStatus
  content: ObservedToolCall['content']
  locations: ObservedToolCall['locations']
  rawInput?: JsonValue
  rawOutput?: JsonValue
}

function toJsonValue(value: unknown): JsonValue | undefined {
  if (value === undefined || value === null) return undefined
  try {
    const json = JSON.parse(JSON.stringify(value)) as JsonValue
    return json === null ? undefined : json
  } catch {
    return undefined
  }
}

function mapKind(kind: ToolKind | null | undefined): ObservedToolKind {
  return kind === null || kind === undefined ? 'other' : TOOL_KIND_MAP[kind]
}

function mapStatus(status: string | null | undefined): ObservedToolStatus {
  return status === null || status === undefined ? 'pending' : (STATUS_MAP[status] ?? 'pending')
}

function mapLocations(
  locations: ToolCall['locations'] | ToolCallUpdate['locations'],
): ObservedToolCall['locations'] {
  if (locations === null || locations === undefined) return []
  return locations.map((location) => ({
    path: location.path,
    ...(location.line === undefined || location.line === null ? {} : { line: location.line }),
  }))
}

/**
 * Per-session accumulator of observed tool calls. One instance per ACP
 * session; `apply` returns the merged snapshot to emit as `tool.observed`.
 */
export class ToolCallProjector {
  private readonly calls = new Map<string, MutableCall>()

  /** Apply a full `tool_call` notification (initial snapshot). */
  apply(call: ToolCall): ObservedToolCall {
    const existing = this.calls.get(call.toolCallId)
    const rawInput = toJsonValue(call.rawInput)
    const rawOutput = toJsonValue(call.rawOutput)
    const next: MutableCall = {
      id: brandId<ObservedToolCallId>(call.toolCallId),
      title: call.title,
      kind: mapKind(call.kind),
      status: mapStatus(call.status),
      content: toolCallContentsToContract(call.content),
      locations: mapLocations(call.locations),
      ...(rawInput === undefined ? {} : { rawInput }),
      ...(rawOutput === undefined ? {} : { rawOutput }),
    }
    // A repeated tool_call for a known id merges like an update (fields the
    // agent re-sends win; absent fields are simply re-declared by the agent).
    this.calls.set(call.toolCallId, existing === undefined ? next : { ...existing, ...next })
    return this.snapshot(call.toolCallId)!
  }

  /** Apply a `tool_call_update` notification (partial fields). */
  applyUpdate(update: ToolCallUpdate): ObservedToolCall {
    const existing = this.calls.get(update.toolCallId)
    const base: MutableCall =
      existing ??
      ({
        id: brandId<ObservedToolCallId>(update.toolCallId),
        title: update.title ?? update.name ?? update.toolCallId,
        kind: 'other',
        status: 'pending',
        content: [],
        locations: [],
      } satisfies MutableCall)
    const rawInput = toJsonValue(update.rawInput)
    const rawOutput = toJsonValue(update.rawOutput)
    const next: MutableCall = {
      ...base,
      ...(update.title !== undefined && update.title !== null ? { title: update.title } : {}),
      ...(update.kind !== undefined && update.kind !== null ? { kind: mapKind(update.kind) } : {}),
      ...(update.status !== undefined && update.status !== null ? { status: mapStatus(update.status) } : {}),
      ...(update.content !== undefined && update.content !== null
        ? { content: toolCallContentsToContract(update.content) }
        : {}),
      ...(update.locations !== undefined && update.locations !== null
        ? { locations: mapLocations(update.locations) }
        : {}),
      ...(rawInput === undefined ? {} : { rawInput }),
      ...(rawOutput === undefined ? {} : { rawOutput }),
    }
    this.calls.set(update.toolCallId, next)
    return this.snapshot(update.toolCallId)!
  }

  /** Forget all state (session end). */
  reset(): void {
    this.calls.clear()
  }

  private snapshot(toolCallId: string): ObservedToolCall | undefined {
    const call = this.calls.get(toolCallId)
    if (call === undefined) return undefined
    return {
      id: call.id,
      title: call.title,
      kind: call.kind,
      status: call.status,
      origin: 'harness-native',
      content: call.content,
      locations: call.locations,
      ...(call.rawInput === undefined ? {} : { rawInput: call.rawInput }),
      ...(call.rawOutput === undefined ? {} : { rawOutput: call.rawOutput }),
    }
  }
}
