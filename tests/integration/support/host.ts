/**
 * Boot helpers for the real-host integration lane (`tests/integration/`).
 *
 * Everything here drives the SAME machinery the smoke chain uses — the
 * plugin's `scripts/lib/dsh-runtime.mjs` resolves the pinned `dsh` CLI and
 * runtime modules, `dsh plugin --profile web add` performs the real install,
 * and `runProfile` from the runtime's own `@deepseek-ai/dsh/profile-boot`
 * boots the composed tree in-process. No DSH service is mocked: the spec
 * talks to `ctx.sessionController` / `ctx.externalAgentRuntimeRemote`, the
 * same objects the Remote gateway would dispatch to.
 */

import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** The subset of `scripts/lib/dsh-runtime.mjs` this lane consumes. */
export interface DshRuntimeLib {
  readonly REPO_ROOT: string
  assertIsolatedHome(home: string): void
  resolveScratchHome(label: string): string
  resolveDshCliPath(): string
  ensureProfileCopyImport(home: string, profile: string): void
  installPluginProfile(profile: string, home: string, source?: string): Promise<number>
  loadRuntimeModule(name: string): Promise<any>
  loadAppBoot(): Promise<any>
  captureDsh(
    args: readonly string[],
    env?: Record<string, string>,
  ): Promise<{ stdout: string; stderr: string; code: number }>
}

const LIB_URL = new URL('../../../packages/plugin/scripts/lib/dsh-runtime.mjs', import.meta.url)

let libPromise: Promise<DshRuntimeLib> | undefined

/** Load the smoke runtime library once per worker. */
export function dshRuntimeLib(): Promise<DshRuntimeLib> {
  libPromise ??= import(pathToFileURL(fileURLToPath(LIB_URL)).href) as Promise<DshRuntimeLib>
  return libPromise
}

/** One booted in-process DSH web profile. */
export interface BootedHost {
  /** The cordis root context; services are read through `ctx.get`/`ctx.<key>`. */
  readonly ctx: unknown
  /** Graceful shutdown controller (`shutdown.shutdown(code)`). */
  readonly shutdown: { shutdown(code: number): Promise<void> }
  /** The isolated `$DSH_HOME` this host runs against. */
  readonly home: string
}

interface RunProfileResult {
  ctx: unknown
  shutdown: BootedHost['shutdown']
}

interface ProfileBootModule {
  runProfile(options: {
    environment: unknown
    profile: string
    patchFiles: readonly string[]
    args: readonly string[]
  }): Promise<RunProfileResult>
}

interface AppBootModule {
  loadLayeredEnv(binName: string, cwd?: string): unknown
}

let modulesPromise: Promise<{ profileBoot: ProfileBootModule; appBoot: AppBootModule }> | undefined

/**
 * Resolve `runProfile` and `loadLayeredEnv` from the RUNTIME under test —
 * the same copies the `dsh` CLI itself loads, so the boot is faithful to a
 * real `dsh --profile web` launch.
 */
export function runtimeModules(): Promise<{
  profileBoot: ProfileBootModule
  appBoot: AppBootModule
}> {
  modulesPromise ??= (async () => {
    const lib = await dshRuntimeLib()
    const [profileBoot, appBoot] = await Promise.all([
      lib.loadRuntimeModule('@deepseek-ai/dsh/profile-boot'),
      lib.loadAppBoot(),
    ])
    return {
      profileBoot: profileBoot as ProfileBootModule,
      appBoot: appBoot as AppBootModule,
    }
  })()
  return modulesPromise
}

/**
 * Boot the `web` profile in-process against an already-installed scratch
 * home. `args` mirrors what the web startup row parses (`--no-open`,
 * `--port 0` for an OS-assigned port so parallel runs never collide).
 */
export async function bootWebHost(options: {
  home: string
  overlayPath?: string
  workdir: string
}): Promise<BootedHost> {
  const { profileBoot, appBoot } = await runtimeModules()
  process.env.DSH_HOME = options.home
  const environment = appBoot.loadLayeredEnv('dsh', options.workdir)
  const { ctx, shutdown } = await profileBoot.runProfile({
    environment,
    profile: 'web',
    patchFiles: options.overlayPath === undefined ? [] : [options.overlayPath],
    args: ['--no-open', '--port', '0', '--host', '127.0.0.1'],
  })
  return { ctx, shutdown, home: options.home }
}

/** Cordis service lookup tolerant of `ctx.get` vs direct property access. */
export function service<T = unknown>(ctx: unknown, name: string): T {
  const holder = ctx as {
    get?: (key: string) => unknown
    [key: string]: unknown
  }
  const viaGet = holder.get?.(name)
  return (viaGet ?? holder[name]) as T
}

/** Create (or reset) the isolated scratch home for one lane run. */
export async function prepareScratchHome(label: string): Promise<string> {
  const lib = await dshRuntimeLib()
  const home = lib.resolveScratchHome(label)
  rmSync(home, { recursive: true, force: true })
  mkdirSync(home, { recursive: true })
  lib.assertIsolatedHome(home)
  return home
}

/** Persist one `--patch` overlay file inside the scratch home. */
export function writeOverlay(home: string, name: string, yaml: string): string {
  const path = join(home, name)
  writeFileSync(path, yaml)
  return path
}
