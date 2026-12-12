/**
 * Contract ↔ MCP type mapping for one endpoint: published descriptors become
 * `tools/list` entries, invocation results become `tools/call` results. The
 * JSON Schemas pass through verbatim — argument validation already happened
 * in the core gateway, so nothing is reinterpreted here.
 *
 * @module @dsh-ear/tool-bridge-mcp/mcp-map
 */

import type { OutputContent } from '@dsh-ear/contracts'
import type { CallToolResult, ContentBlock, Tool, ToolAnnotations } from '@modelcontextprotocol/server'
import type { ExposedToolDescriptor, ToolInvocationResult } from '@dsh-ear/core'

/**
 * Map one published descriptor onto the MCP `Tool` shape `tools/list`
 * advertises. Annotation names differ between the two vocabularies
 * (`readOnly` → `readOnlyHint`, …); keys with no MCP equivalent are dropped —
 * they carry no wire meaning anyway.
 */
export function toMcpTool(descriptor: ExposedToolDescriptor): Tool {
  const annotations = toMcpAnnotations(descriptor.annotations)
  return {
    name: descriptor.exposedName,
    ...(descriptor.title !== undefined ? { title: descriptor.title } : {}),
    description: descriptor.description,
    inputSchema: descriptor.inputSchema as Tool['inputSchema'],
    ...(descriptor.outputSchema !== undefined
      ? { outputSchema: descriptor.outputSchema as Tool['outputSchema'] }
      : {}),
    ...(annotations !== undefined ? { annotations } : {}),
  }
}

function toMcpAnnotations(
  annotations: Readonly<Record<string, boolean>> | undefined,
): ToolAnnotations | undefined {
  if (annotations === undefined) return undefined
  const mapped: {
    readOnlyHint?: boolean
    destructiveHint?: boolean
    idempotentHint?: boolean
    openWorldHint?: boolean
  } = {}
  if (annotations.readOnly !== undefined) mapped.readOnlyHint = annotations.readOnly
  if (annotations.destructive !== undefined) mapped.destructiveHint = annotations.destructive
  if (annotations.idempotent !== undefined) mapped.idempotentHint = annotations.idempotent
  if (annotations.openWorld !== undefined) mapped.openWorldHint = annotations.openWorld
  return Object.keys(mapped).length === 0 ? undefined : mapped
}

/**
 * Map framework {@link OutputContent} onto MCP content blocks. An image
 * without inline data degrades to a `resource_link` (MCP images require
 * base64 `data`); every other kind maps one-to-one.
 */
export function toContentBlocks(content: readonly OutputContent[]): ContentBlock[] {
  const blocks: ContentBlock[] = []
  for (const item of content) {
    switch (item.type) {
      case 'text':
        blocks.push({ type: 'text', text: item.text })
        break
      case 'image':
        if (item.data !== undefined) {
          blocks.push({ type: 'image', data: item.data, mimeType: item.mimeType })
        } else if (item.uri !== undefined) {
          blocks.push({
            type: 'resource_link',
            uri: item.uri,
            name: resourceName(item.uri),
            ...(item.mimeType !== undefined ? { mimeType: item.mimeType } : {}),
          })
        }
        break
      case 'audio':
        blocks.push({ type: 'audio', data: item.data, mimeType: item.mimeType })
        break
      case 'resource':
        blocks.push({
          type: 'resource',
          resource:
            item.text !== undefined
              ? {
                  uri: item.uri,
                  ...(item.mimeType !== undefined ? { mimeType: item.mimeType } : {}),
                  text: item.text,
                }
              : {
                  uri: item.uri,
                  ...(item.mimeType !== undefined ? { mimeType: item.mimeType } : {}),
                  blob: item.blob ?? '',
                },
        })
        break
      case 'resource-link':
        blocks.push({
          type: 'resource_link',
          uri: item.uri,
          name: item.name,
          ...(item.mimeType !== undefined ? { mimeType: item.mimeType } : {}),
        })
        break
    }
  }
  return blocks
}

function resourceName(uri: string): string {
  try {
    const segment = new URL(uri).pathname.split('/').filter(Boolean).pop()
    if (segment !== undefined && segment !== '') return decodeURIComponent(segment)
  } catch {
    // not a URL — fall through to the raw tail
  }
  const tail = uri.split('/').filter(Boolean).pop()
  return tail === undefined || tail === '' ? 'resource' : tail
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Map one gateway result onto a `tools/call` result. `structuredContent`
 * must be a JSON object on the wire: a non-object value is appended as a
 * JSON text block instead of being silently dropped.
 */
export function toCallToolResult(result: ToolInvocationResult): CallToolResult {
  const content = [...toContentBlocks(result.content)]
  const out: {
    content: ContentBlock[]
    structuredContent?: Record<string, unknown>
    isError?: boolean
  } = { content }
  if (result.isError) out.isError = true
  if (result.structuredContent !== undefined) {
    if (isPlainObject(result.structuredContent)) {
      out.structuredContent = result.structuredContent as Record<string, unknown>
    } else {
      content.push({ type: 'text', text: JSON.stringify(result.structuredContent) })
    }
  }
  return out as CallToolResult
}
