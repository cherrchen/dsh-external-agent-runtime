/**
 * Conversion of admitted DSH `UserMessage` content into the runtime's
 * protocol-neutral `InputContent`. Attachment-backed blocks resolve through
 * the host `attachments` service when mounted; block kinds the contract
 * cannot carry fail closed with `INVALID_INPUT`, and a missing attachment
 * service fails with `UNSUPPORTED` — nothing is silently dropped.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ContentBlock, UserMessage } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-attachment'
import { RuntimeError, unsupported } from '@dsh-ear/contracts'
import type { InputContent } from '@dsh-ear/contracts'

/**
 * Convert one admitted user message's blocks to runtime input content.
 * @param ctx - host context used to reach the optional `attachments` service.
 * @param message - the claimed inbox message.
 * @returns the converted content, in block order.
 * @throws RuntimeError `INVALID_INPUT` for block kinds the runtime input
 *   contract cannot carry, `UNSUPPORTED` when a needed attachment service
 *   is absent.
 */
export async function userMessageToInput(ctx: Context, message: UserMessage): Promise<InputContent[]> {
  const out: InputContent[] = []
  for (const block of message.content) {
    out.push(await blockToInput(ctx, block))
  }
  return out
}

async function blockToInput(ctx: Context, block: ContentBlock): Promise<InputContent> {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text }
    case 'image':
      return imageToInput(ctx, block)
    case 'file':
      return fileToInput(ctx, block)
    default:
      throw new RuntimeError(
        'INVALID_INPUT',
        `user message block "${(block as { type: string }).type}" cannot be carried to the external runtime`,
      )
  }
}

async function imageToInput(
  ctx: Context,
  block: Extract<ContentBlock, { type: 'image' }>,
): Promise<InputContent> {
  const attachments = ctx.get('attachments')
  if (attachments === undefined) {
    throw unsupported('image input', 'the host attachments service is not mounted')
  }
  const stored = await attachments.readImage(block.attachment)
  return {
    type: 'image',
    mimeType: stored.ref.mediaType,
    data: Buffer.from(stored.data).toString('base64'),
  }
}

async function fileToInput(
  ctx: Context,
  block: Extract<ContentBlock, { type: 'file' }>,
): Promise<InputContent> {
  const attachments = ctx.get('attachments')
  if (attachments === undefined) {
    throw unsupported('file input', 'the host attachments service is not mounted')
  }
  const hostPath = attachments.fileHostPath(block.attachment)
  if (hostPath !== undefined) {
    return {
      type: 'resource-link',
      uri: `file://${hostPath}`,
      name: block.attachment.name,
    }
  }
  const chunks: Uint8Array[] = []
  for await (const chunk of attachments.readFileStream(block.attachment)) {
    chunks.push(chunk)
  }
  const bytes = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)))
  return {
    type: 'resource',
    uri: `dsh-attachment://${block.attachment.attachmentId}`,
    blob: bytes.toString('base64'),
  }
}
