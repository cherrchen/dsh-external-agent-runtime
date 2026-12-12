/**
 * Opaque identities that cross package, process, persistence, or wire
 * boundaries. Each one is a branded string so an id of one kind can never be
 * passed where another kind is expected.
 *
 * @module @dsh-ear/contracts/ids
 */

declare const brand: unique symbol

/** A string carrying a compile-time brand `B`; the serialized value is the plain string. */
export type Branded<B extends string> = string & { readonly [brand]: B }

/** Identity of one Agent Runtime Port implementation, e.g. `acp` or `test`. */
export type RuntimeId = Branded<'RuntimeId'>
/** Identity of one configured agent definition, e.g. `codex` or `claude-code`. */
export type AgentDefinitionId = Branded<'AgentDefinitionId'>
/** Identity of one framework-owned runtime session. A host binding may reuse its own session id here. */
export type RuntimeSessionId = Branded<'RuntimeSessionId'>
/** Identity the external harness assigned to its native session (for ACP: `sessionId`). */
export type ExternalSessionId = Branded<'ExternalSessionId'>
/** Identity of one turn: one admitted input and everything the external harness did for it. */
export type TurnId = Branded<'TurnId'>
/** Identity of one admitted input item. */
export type InputId = Branded<'InputId'>
/** Identity of one tool call observed in the external harness's event stream. */
export type ObservedToolCallId = Branded<'ObservedToolCallId'>
/** Identity of one pending permission request raised by the external harness. */
export type PermissionRequestId = Branded<'PermissionRequestId'>
/** Identity of one tool contributor (normally the contributing plugin's package name). */
export type ToolContributorId = Branded<'ToolContributorId'>
/** Contributor-scoped tool name; unique only together with its contributor. */
export type ContributedToolName = Branded<'ContributedToolName'>
/** Globally unique identity of one registered contributed tool (`<contributor>/<name>#<generation>`). */
export type ContributedToolId = Branded<'ContributedToolId'>
/** Identity of one session-scoped execution grant. */
export type ToolGrantId = Branded<'ToolGrantId'>
/** Identity of one contributed-tool execution request. */
export type ToolExecutionId = Branded<'ToolExecutionId'>

/**
 * Admit a plain string as a branded id. Validation belongs to the boundary that
 * receives the value; this only rejects the empty string.
 * @param value - non-empty serialized id.
 * @returns the same string, branded.
 * @throws TypeError when `value` is empty.
 */
export function brandId<T extends Branded<string>>(value: string): T {
  if (value.length === 0) throw new TypeError('id must be a non-empty string')
  return value as T
}
