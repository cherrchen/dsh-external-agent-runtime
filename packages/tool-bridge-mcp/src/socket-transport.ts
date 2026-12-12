/**
 * A {@link Transport} over a loopback TCP socket using the MCP stdio
 * framing — newline-delimited JSON-RPC, exactly what `StdioServerTransport`
 * speaks. The stdio proxy bin is a byte pipe between the harness's stdio
 * and this socket, so the host side needs no MCP knowledge of its own
 * beyond this transport.
 *
 * Framing and flow control mirror `StdioServerTransport`: the SDK's
 * {@link ReadBuffer} splits the byte stream into messages (UTF-8 safe,
 * bounded), `serializeMessage` supplies the trailing newline, and `send`
 * resolves on drain so kernel backpressure propagates to the protocol.
 *
 * @module @dsh-ear/tool-bridge-mcp/socket-transport
 */

import type {
  JSONRPCMessage,
  MessageExtraInfo,
  Transport,
  TransportSendOptions,
} from '@modelcontextprotocol/server'
import { ReadBuffer, serializeMessage } from '@modelcontextprotocol/server'
import type { Socket } from 'node:net'

/**
 * One socket ↔ one MCP session. `initial` carries bytes already read past
 * the auth line by the accept loop, so nothing is lost at the hand-off.
 */
export class SocketTransport implements Transport {
  onclose?: () => void
  onerror?: (error: Error) => void
  onmessage?: <T extends JSONRPCMessage>(message: T, extra?: MessageExtraInfo) => void

  private readonly readBuffer = new ReadBuffer()
  private closed = false
  private started = false
  private closeNotified = false
  private pendingInitial: Buffer | undefined

  constructor(
    private readonly socket: Socket,
    initial?: Buffer,
  ) {
    if (initial !== undefined && initial.length > 0) this.pendingInitial = initial
  }

  async start(): Promise<void> {
    if (this.started) throw new Error('SocketTransport already started')
    this.started = true
    this.socket.on('data', (chunk: Buffer) => this.onData(chunk))
    this.socket.on('close', () => this.notifyClose())
    this.socket.on('error', (error) => this.handleError(error))
    this.socket.on('end', () => {
      void this.close()
    })
    const initial = this.pendingInitial
    this.pendingInitial = undefined
    if (initial !== undefined) {
      try {
        this.readBuffer.append(initial)
      } catch (error) {
        this.handleError(error instanceof Error ? error : new Error(String(error)))
        return
      }
    }
    this.processReadBuffer()
    // The peer may have closed while the auth check was in flight; the
    // 'close' event then fired before these listeners existed.
    if (this.socket.destroyed) this.notifyClose()
  }

  async send(message: JSONRPCMessage, _options?: TransportSendOptions): Promise<void> {
    if (this.closed || this.socket.destroyed) {
      throw new Error('SocketTransport is closed')
    }
    const json = serializeMessage(message)
    return new Promise((resolve, reject) => {
      let settled = false
      const cleanup = (): void => {
        this.socket.off('error', onError)
        this.socket.off('drain', onDrain)
      }
      const onError = (error: Error): void => {
        if (settled) return
        settled = true
        cleanup()
        reject(error)
      }
      const onDrain = (): void => {
        if (settled) return
        settled = true
        cleanup()
        resolve()
      }
      this.socket.once('error', onError)
      if (this.socket.write(json)) {
        settled = true
        cleanup()
        resolve()
      } else {
        this.socket.once('drain', onDrain)
      }
    })
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.pendingInitial = undefined
    this.readBuffer.clear()
    this.socket.destroy()
  }

  private onData(chunk: Buffer): void {
    try {
      this.readBuffer.append(chunk)
      this.processReadBuffer()
    } catch (error) {
      this.handleError(error instanceof Error ? error : new Error(String(error)))
      void this.close()
    }
  }

  private processReadBuffer(): void {
    for (;;) {
      let message: JSONRPCMessage | null
      try {
        message = this.readBuffer.readMessage()
      } catch (error) {
        this.handleError(error instanceof Error ? error : new Error(String(error)))
        return
      }
      if (message === null) return
      this.onmessage?.(message)
    }
  }

  private notifyClose(): void {
    if (this.closeNotified) return
    this.closeNotified = true
    this.onclose?.()
  }

  private handleError(error: Error): void {
    this.onerror?.(error)
  }
}
