/**
 * Agent→client host-service handlers: `fs/*` and `terminal/*` requests are
 * registered ONLY when the agent definition opted in via `hostCapabilities`
 * AND the host actually provides the service (AD-05). Everything else the
 * agent asks for is answered by the SDK's default method-not-found.
 *
 * @module @dsh-ear/adapter-acp/protocol/host-services
 */

import { methods } from '@agentclientprotocol/sdk'
import type { ClientApp } from '@agentclientprotocol/sdk'
import type {
  CreateTerminalRequest,
  KillTerminalRequest,
  ReadTextFileRequest,
  ReleaseTerminalRequest,
  TerminalOutputRequest,
  WaitForTerminalExitRequest,
  WriteTextFileRequest,
} from '@agentclientprotocol/sdk'
import type { AgentDefinition } from '@dsh-ear/contracts'
import type { HostServices } from '@dsh-ear/core'

function envToRecord(env: CreateTerminalRequest['env']): Record<string, string> | undefined {
  if (env === undefined || env === null || env.length === 0) return undefined
  const out: Record<string, string> = {}
  for (const entry of env) out[entry.name] = entry.value
  return out
}

/**
 * Register fs/terminal handlers on the client app for the capabilities the
 * definition opted into and the host provides. Returns the list of methods
 * actually registered (for tests and probe diagnostics).
 */
export function registerHostServiceHandlers(
  app: ClientApp,
  definition: AgentDefinition,
  host: HostServices,
): string[] {
  const registered: string[] = []
  const optIn = definition.hostCapabilities ?? {}

  if (optIn.fileSystem === true && host.fileSystem !== undefined) {
    const fs = host.fileSystem
    app.onRequest(methods.client.fs.readTextFile, async ({ params }: { params: ReadTextFileRequest }) => ({
      content: await fs.readTextFile(params.path, {
        ...(params.line === undefined || params.line === null ? {} : { line: params.line }),
        ...(params.limit === undefined || params.limit === null ? {} : { limit: params.limit }),
      }),
    }))
    app.onRequest(methods.client.fs.writeTextFile, async ({ params }: { params: WriteTextFileRequest }) => {
      await fs.writeTextFile(params.path, params.content)
      return {}
    })
    registered.push(methods.client.fs.readTextFile, methods.client.fs.writeTextFile)
  }

  if (optIn.terminal === true && host.terminals !== undefined) {
    const terminals = host.terminals
    app.onRequest(methods.client.terminal.create, async ({ params }: { params: CreateTerminalRequest }) => {
      const env = envToRecord(params.env)
      const created = await terminals.create({
        command: params.command,
        args: params.args ?? [],
        ...(params.cwd === undefined || params.cwd === null ? {} : { cwd: params.cwd }),
        ...(env === undefined ? {} : { env }),
        ...(params.outputByteLimit === undefined || params.outputByteLimit === null
          ? {}
          : { outputByteLimit: params.outputByteLimit }),
      })
      return { terminalId: created.terminalId }
    })
    app.onRequest(methods.client.terminal.output, async ({ params }: { params: TerminalOutputRequest }) => {
      const out = await terminals.output(params.terminalId)
      return {
        output: out.output,
        truncated: out.truncated,
        ...(out.exitStatus === undefined
          ? {}
          : {
              exitStatus: {
                ...(out.exitStatus.exitCode === null ? {} : { exitCode: out.exitStatus.exitCode }),
                ...(out.exitStatus.signal === null ? {} : { signal: out.exitStatus.signal }),
              },
            }),
      }
    })
    app.onRequest(
      methods.client.terminal.waitForExit,
      async ({ params }: { params: WaitForTerminalExitRequest }) => {
        const exit = await terminals.waitForExit(params.terminalId)
        return {
          ...(exit.exitCode === null ? {} : { exitCode: exit.exitCode }),
          ...(exit.signal === null ? {} : { signal: exit.signal }),
        }
      },
    )
    app.onRequest(methods.client.terminal.kill, async ({ params }: { params: KillTerminalRequest }) => {
      await terminals.kill(params.terminalId)
      return {}
    })
    app.onRequest(methods.client.terminal.release, async ({ params }: { params: ReleaseTerminalRequest }) => {
      await terminals.release(params.terminalId)
      return {}
    })
    registered.push(
      methods.client.terminal.create,
      methods.client.terminal.output,
      methods.client.terminal.waitForExit,
      methods.client.terminal.kill,
      methods.client.terminal.release,
    )
  }

  return registered
}
