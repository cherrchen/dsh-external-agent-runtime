#!/usr/bin/env node
/**
 * Replay agent for the protocol-replay lane: a fake ACP harness that answers
 * client→agent requests with the recorded agent→client messages from a
 * transcript JSONL (written by scripts/capture-acp-transcript.mjs).
 *
 * Driven by `REPLAY_TRANSCRIPT=<path>`. Protocol:
 *   - incoming client requests are matched to recorded `out` requests BY METHOD
 *     in order (params are not compared — the replay cwd/prompt may differ);
 *   - every recorded agent→client notification/request positioned before the
 *     recorded response is emitted first (agent→client request ids are
 *     rewritten to `replay-N` to avoid colliding with live client ids);
 *   - the recorded response is then sent back under the LIVE request id;
 *   - the response is held until every emitted agent→client request has been
 *     answered by the client (permission round-trips stay honest), with a
 *     timeout fallback;
 *   - client→agent notifications (session/cancel, …) and responses to our
 *     emitted requests are consumed but otherwise ignored.
 *
 * Exit: stdin EOF (the adapter closes the stream on connection close).
 */

import { readFileSync } from 'node:fs'

const TRANSCRIPT = process.env.REPLAY_TRANSCRIPT
if (TRANSCRIPT === undefined) {
  console.error('REPLAY_TRANSCRIPT is required')
  process.exit(2)
}

const entries = readFileSync(TRANSCRIPT, 'utf8')
  .split('\n')
  .filter((line) => line.trim().length > 0)
  .map((line) => JSON.parse(line))

// Recorded client→agent requests, consumed FIFO per method.
const pendingByMethod = new Map()
entries.forEach((entry, index) => {
  const message = entry.message
  if (
    entry.direction === 'out' &&
    typeof message === 'object' &&
    message !== null &&
    typeof message.method === 'string' &&
    message.id !== undefined
  ) {
    const queue = pendingByMethod.get(message.method) ?? []
    queue.push({ index, id: message.id })
    pendingByMethod.set(message.method, queue)
  }
})

let emitCursor = 0
let replayId = 0
const outstanding = new Set() // rewritten agent→client request ids awaiting answers
const OUTSTANDING_TIMEOUT_MS = 10_000

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

/** Emit recorded agent→client requests/notifications before transcript index `until`. */
function emitUntil(until) {
  while (emitCursor < until) {
    const entry = entries[emitCursor]
    emitCursor += 1
    if (entry.direction !== 'in') continue
    const message = entry.message
    if (typeof message !== 'object' || message === null || typeof message.method !== 'string') {
      continue // recorded response to a client request — we send our own
    }
    if (message.id === undefined) {
      send(message) // notification (session/update, …)
      continue
    }
    // Agent→client request (session/request_permission, fs/*, terminal/*):
    // rewrite the id so it cannot collide with live client request ids.
    replayId += 1
    const rewrittenId = `replay-${replayId}`
    outstanding.add(rewrittenId)
    send({ ...message, id: rewrittenId })
  }
}

function waitForOutstanding() {
  if (outstanding.size === 0) return Promise.resolve()
  return new Promise((resolve) => {
    const deadline = Date.now() + OUTSTANDING_TIMEOUT_MS
    const check = () => {
      if (outstanding.size === 0 || Date.now() > deadline) {
        resolve()
        return
      }
      setTimeout(check, 5)
    }
    check()
  })
}

async function handleClientMessage(message) {
  if (process.env.REPLAY_DEBUG !== undefined) {
    const { appendFileSync } = await import('node:fs')
    appendFileSync(process.env.REPLAY_DEBUG, `<< ${JSON.stringify(message).slice(0, 300)}\n`)
  }
  if (typeof message.method !== 'string') return
  if (message.id === undefined) return // client→agent notification: ignore

  // Find the next recorded client→agent request with this method.
  const queue = pendingByMethod.get(message.method)
  const recorded = queue?.shift()
  if (recorded === undefined) {
    send({
      jsonrpc: '2.0',
      id: message.id,
      error: { code: -32601, message: `no recorded request for ${message.method}` },
    })
    return
  }

  // Locate the recorded response (first 'in' entry after the request whose
  // id matches and which carries no method).
  let responseIndex = -1
  for (let i = recorded.index + 1; i < entries.length; i += 1) {
    const candidate = entries[i]
    if (
      candidate.direction === 'in' &&
      typeof candidate.message === 'object' &&
      candidate.message !== null &&
      candidate.message.method === undefined &&
      candidate.message.id === recorded.id
    ) {
      responseIndex = i
      break
    }
  }
  if (responseIndex === -1) {
    send({
      jsonrpc: '2.0',
      id: message.id,
      error: { code: -32603, message: 'recorded response not found' },
    })
    return
  }

  emitUntil(responseIndex)
  const recordedResponse = entries[responseIndex].message
  await waitForOutstanding()
  if ('result' in recordedResponse) {
    send({ jsonrpc: '2.0', id: message.id, result: recordedResponse.result })
  } else {
    send({ jsonrpc: '2.0', id: message.id, error: recordedResponse.error })
  }
}

let buffer = ''
const queue = []
let draining = false

async function drain() {
  if (draining) return
  draining = true
  try {
    while (queue.length > 0) {
      // eslint-disable-next-line no-await-in-loop
      await handleClientMessage(queue.shift())
    }
  } finally {
    draining = false
    if (queue.length > 0) void drain()
  }
}

process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let newline = buffer.indexOf('\n')
  while (newline !== -1) {
    const line = buffer.slice(0, newline)
    buffer = buffer.slice(newline + 1)
    newline = buffer.indexOf('\n')
    if (line.trim().length === 0) continue
    try {
      const message = JSON.parse(line)
      // Responses to our emitted agent→client requests must be applied
      // immediately: the serial request queue may be parked inside
      // waitForOutstanding waiting for exactly this message.
      if (typeof message.method !== 'string' && message.id !== undefined) {
        outstanding.delete(message.id)
      } else {
        queue.push(message)
      }
    } catch {
      // Not JSON — ignore.
    }
  }
  void drain()
})
process.stdin.on('end', () => process.exit(0))
