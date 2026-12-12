/**
 * Pure capability checks: which inputs a negotiated {@link AgentCapabilities}
 * accepts, which session operations exist, and whether contributed tools can
 * reach the harness at all. Every answer is derived from the negotiated
 * capability set — never from hopes.
 *
 * @module @dsh-ear/core/domain/capabilities
 */

import type {
  AgentCapabilities,
  Capability,
  InputCapabilities,
  InputContent,
  ToolEndpointTransport,
} from '@dsh-ear/contracts'

/** The `capabilities.input` field guarding each content kind. */
function inputCapabilityFor(content: InputContent): keyof Omit<InputCapabilities, 'text'> | 'text' {
  switch (content.type) {
    case 'text':
      return 'text'
    case 'image':
      return 'image'
    case 'audio':
      return 'audio'
    case 'resource':
      return 'embeddedResource'
    case 'resource-link':
      return 'resourceLink'
  }
}

/**
 * The reason the first unsupported content kind names, or `undefined` when
 * every item is acceptable. Plain text is always accepted; every other kind
 * must be explicitly negotiated.
 * @param capabilities - the negotiated capability set.
 * @param content - the admitted input items.
 */
export function unsupportedContentReason(
  capabilities: AgentCapabilities,
  content: readonly InputContent[],
): string | undefined {
  for (const item of content) {
    const kind = inputCapabilityFor(item)
    if (kind === 'text') continue
    const capability: Capability = capabilities.input[kind]
    if (capability.supported === false) {
      return `${item.type} input is not supported: ${capability.reason}`
    }
  }
  return undefined
}

/** Whether the harness negotiated steering into a running turn. */
export function steeringSupported(capabilities: AgentCapabilities): boolean {
  return capabilities.session.steering.supported
}

/** Whether the harness negotiated turn cancellation. */
export function cancelSupported(capabilities: AgentCapabilities): boolean {
  return capabilities.session.cancel.supported
}

/** Whether the harness negotiated runtime-owned configuration. */
export function configurationSupported(capabilities: AgentCapabilities): boolean {
  return capabilities.configuration.supported
}

/**
 * Whether contributed tools could reach this harness through the exposure
 * port: injection must not be `none` and at least one transport must overlap.
 * @param capabilities - the negotiated capability set.
 * @param portTransports - transports the configured exposure port serves.
 * @returns `undefined` when exposure is possible, else the reason it is not.
 */
export function toolExposureBlocker(
  capabilities: AgentCapabilities,
  portTransports: readonly ToolEndpointTransport[],
): string | undefined {
  if (capabilities.tools.injection === 'none') {
    return 'the harness accepts no host-provided tools'
  }
  const shared = capabilities.tools.transports.some((transport) => portTransports.includes(transport))
  if (!shared) return 'no tool endpoint transport is shared with the harness'
  return undefined
}
