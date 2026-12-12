/**
 * Unit tests for `userMessageToInput`: DSH `UserMessage` content blocks →
 * runtime `InputContent`, with attachment resolution through the optional
 * host `attachments` service, INVALID_INPUT for uncarriable block kinds and
 * UNSUPPORTED when the attachment service is absent.
 */

import { describe, expect, it } from 'vitest'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import { createFakeCordisContext } from '../support/fakes.ts'
import { userMessageToInput } from '../../src/agent/content.ts'

function message(content: unknown[]): UserMessage {
  return {
    id: 'm-1',
    role: 'user',
    source: { kind: 'user' },
    content,
  } as unknown as UserMessage
}

const PNG_REF = {
  attachmentId: 'sha256:abc',
  mediaType: 'image/png',
  bytes: 4,
  width: 1,
  height: 1,
}

const FILE_REF = {
  attachmentId: 'sha256:def',
  name: 'notes.txt',
  bytes: 5,
}

describe('userMessageToInput', () => {
  it('maps a text block', async () => {
    const fake = createFakeCordisContext()
    const out = await userMessageToInput(fake.ctx, message([{ type: 'text', text: 'hi' }]))
    expect(out).toEqual([{ type: 'text', text: 'hi' }])
  })

  it('preserves block order across kinds', async () => {
    const fake = createFakeCordisContext()
    fake.services.set('attachments', {
      readImage: async () => ({ ref: PNG_REF, data: new Uint8Array([1, 2, 3]) }),
      fileHostPath: () => '/host/file.txt',
      readFileStream: async function* () {},
    })
    const out = await userMessageToInput(
      fake.ctx,
      message([
        { type: 'text', text: 'a' },
        { type: 'image', attachment: PNG_REF },
        { type: 'file', attachment: FILE_REF },
        { type: 'text', text: 'b' },
      ]),
    )
    expect(out.map((block) => block.type)).toEqual(['text', 'image', 'resource-link', 'text'])
    expect(out[1]).toMatchObject({ mimeType: 'image/png' })
    expect(out[2]).toMatchObject({ uri: 'file:///host/file.txt', name: 'notes.txt' })
  })

  it('base64-encodes image bytes from the attachments service', async () => {
    const fake = createFakeCordisContext()
    fake.services.set('attachments', {
      readImage: async () => ({ ref: PNG_REF, data: new Uint8Array([104, 105]) }),
    })
    const out = await userMessageToInput(fake.ctx, message([{ type: 'image', attachment: PNG_REF }]))
    expect(out).toEqual([{ type: 'image', mimeType: 'image/png', data: 'aGk=' }])
  })

  it('throws UNSUPPORTED for image input without the attachments service', async () => {
    const fake = createFakeCordisContext()
    await expect(
      userMessageToInput(fake.ctx, message([{ type: 'image', attachment: PNG_REF }])),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED' })
  })

  it('emits a resource-link when the file has a host path', async () => {
    const fake = createFakeCordisContext()
    fake.services.set('attachments', {
      fileHostPath: () => '/data/notes.txt',
      readFileStream: async function* () {
        yield new Uint8Array([120])
      },
    })
    const out = await userMessageToInput(fake.ctx, message([{ type: 'file', attachment: FILE_REF }]))
    expect(out).toEqual([{ type: 'resource-link', uri: 'file:///data/notes.txt', name: 'notes.txt' }])
  })

  it('falls back to an inline resource when no host path exists', async () => {
    const fake = createFakeCordisContext()
    fake.services.set('attachments', {
      fileHostPath: () => undefined,
      readFileStream: async function* () {
        yield new Uint8Array([104])
        yield new Uint8Array([105])
      },
    })
    const out = await userMessageToInput(fake.ctx, message([{ type: 'file', attachment: FILE_REF }]))
    expect(out).toEqual([{ type: 'resource', uri: 'dsh-attachment://sha256:def', blob: 'aGk=' }])
  })

  it('throws UNSUPPORTED for file input without the attachments service', async () => {
    const fake = createFakeCordisContext()
    await expect(
      userMessageToInput(fake.ctx, message([{ type: 'file', attachment: FILE_REF }])),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED' })
  })

  it('throws INVALID_INPUT for block kinds the contract cannot carry', async () => {
    const fake = createFakeCordisContext()
    await expect(
      userMessageToInput(fake.ctx, message([{ type: 'reasoning', text: 'think' }])),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })
})
