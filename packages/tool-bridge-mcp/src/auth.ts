/**
 * Endpoint secrets: unguessable bearer tokens compared in constant time.
 *
 * @module @dsh-ear/tool-bridge-mcp/auth
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/** Bytes of entropy in one endpoint token (192 bits, base64url → 32 chars). */
const TOKEN_BYTES = 24

/**
 * Mint a fresh endpoint token.
 * @returns a URL-safe random token.
 */
export function mintToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url')
}

/**
 * Constant-time string equality. Both sides are hashed first so the compare
 * never leaks length and `timingSafeEqual` never sees mismatched buffers.
 */
export function tokenEquals(candidate: string, expected: string): boolean {
  const a = createHash('sha256').update(candidate, 'utf8').digest()
  const b = createHash('sha256').update(expected, 'utf8').digest()
  return timingSafeEqual(a, b)
}
