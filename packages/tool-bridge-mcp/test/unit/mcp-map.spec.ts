/**
 * Unit tests for the contract ↔ MCP mapping: published descriptors become
 * honest `tools/list` entries and invocation results become `tools/call`
 * results without reinterpretation.
 */

import { describe, expect, it } from 'vitest'
import type { ExposedToolDescriptor, ToolInvocationResult } from '@dsh-ear/core'
import { toCallToolResult, toContentBlocks, toMcpTool } from '../../src/mcp-map.ts'

const DESCRIPTOR: ExposedToolDescriptor = {
  exposedName: 'echo-1',
  title: 'Echo',
  description: 'echoes its input',
  inputSchema: {
    type: 'object',
    required: ['value'],
    properties: { value: { type: 'string' } },
    additionalProperties: false,
  },
  outputSchema: { type: 'object' },
  annotations: { readOnly: true, destructive: false },
}

describe('toMcpTool', () => {
  it('maps name, title, description and schemas verbatim', () => {
    const tool = toMcpTool(DESCRIPTOR)
    expect(tool.name).toBe('echo-1')
    expect(tool.title).toBe('Echo')
    expect(tool.description).toBe('echoes its input')
    expect(tool.inputSchema).toEqual(DESCRIPTOR.inputSchema)
    expect(tool.outputSchema).toEqual({ type: 'object' })
  })

  it('maps contract annotation names onto MCP hint names and drops the rest', () => {
    const tool = toMcpTool(DESCRIPTOR)
    expect(tool.annotations).toEqual({ readOnlyHint: true, destructiveHint: false })
  })

  it('omits absent optional fields', () => {
    const minimal: ExposedToolDescriptor = {
      exposedName: 'bare',
      description: 'no optionals',
      inputSchema: { type: 'object' },
    }
    const tool = toMcpTool(minimal)
    expect(tool).not.toHaveProperty('title')
    expect(tool).not.toHaveProperty('outputSchema')
    expect(tool).not.toHaveProperty('annotations')
  })

  it('drops annotations that carry no MCP hint', () => {
    const tool = toMcpTool({
      ...minimalDescriptor(),
      annotations: { customFlag: true },
    })
    expect(tool).not.toHaveProperty('annotations')
  })
})

function minimalDescriptor(): ExposedToolDescriptor {
  return { exposedName: 'x', description: 'd', inputSchema: { type: 'object' } }
}

describe('toContentBlocks', () => {
  it('maps text verbatim', () => {
    expect(toContentBlocks([{ type: 'text', text: 'hi' }])).toEqual([{ type: 'text', text: 'hi' }])
  })

  it('maps inline image and audio', () => {
    expect(
      toContentBlocks([
        { type: 'image', mimeType: 'image/png', data: 'aGk=' },
        { type: 'audio', mimeType: 'audio/wav', data: 'AA==' },
      ]),
    ).toEqual([
      { type: 'image', data: 'aGk=', mimeType: 'image/png' },
      { type: 'audio', data: 'AA==', mimeType: 'audio/wav' },
    ])
  })

  it('degrades a uri-only image to a resource link', () => {
    expect(toContentBlocks([{ type: 'image', mimeType: 'image/png', uri: 'https://x.test/a.png' }])).toEqual([
      { type: 'resource_link', uri: 'https://x.test/a.png', name: 'a.png', mimeType: 'image/png' },
    ])
  })

  it('drops an image carrying neither data nor uri', () => {
    expect(toContentBlocks([{ type: 'image', mimeType: 'image/png' }])).toEqual([])
  })

  it('maps embedded resources to text or blob contents', () => {
    expect(
      toContentBlocks([
        { type: 'resource', uri: 'file:///a.txt', mimeType: 'text/plain', text: 'body' },
        { type: 'resource', uri: 'file:///b.bin', blob: 'AA==' },
      ]),
    ).toEqual([
      {
        type: 'resource',
        resource: { uri: 'file:///a.txt', mimeType: 'text/plain', text: 'body' },
      },
      { type: 'resource', resource: { uri: 'file:///b.bin', blob: 'AA==' } },
    ])
  })

  it('maps resource links', () => {
    expect(toContentBlocks([{ type: 'resource-link', uri: 'https://x.test/d', name: 'doc' }])).toEqual([
      { type: 'resource_link', uri: 'https://x.test/d', name: 'doc' },
    ])
  })
})

describe('toCallToolResult', () => {
  const base: ToolInvocationResult = {
    isError: false,
    content: [{ type: 'text', text: 'done' }],
  }

  it('passes content and structuredContent through', () => {
    const result = toCallToolResult({
      ...base,
      structuredContent: { answer: 42 },
    })
    expect(result.content).toEqual([{ type: 'text', text: 'done' }])
    expect(result.structuredContent).toEqual({ answer: 42 })
    expect(result.isError).toBeUndefined()
  })

  it('marks isError only when the gateway says so', () => {
    expect(toCallToolResult({ ...base, isError: true }).isError).toBe(true)
    expect(toCallToolResult(base).isError).toBeUndefined()
  })

  it('appends non-object structuredContent as JSON text instead of dropping it', () => {
    const result = toCallToolResult({ ...base, structuredContent: [1, 2] })
    expect(result.structuredContent).toBeUndefined()
    expect(result.content).toEqual([
      { type: 'text', text: 'done' },
      { type: 'text', text: '[1,2]' },
    ])
  })
})
