/**
 * Cordis loader entry access for the real-host lane.
 *
 * The loader (`ctx.loader`, a `@deepseek-ai/cordis-plugin-loader` `Loader`)
 * owns the composed entry tree: every mounted plugin row is an `Entry` whose
 * `update({ disabled })` runs the SAME dispose/re-apply path a config-file
 * edit takes — `fiber.dispose()` unloads the plugin (all `ctx.effect`
 * cleanups), and clearing `disabled` re-imports and re-applies it. These
 * helpers only read/drive that public loader surface; they never reach into
 * plugin internals.
 */

import { service } from './host.ts'

/** The slice of a loader `Entry` the lane needs (structural, `any`-free). */
export interface LoaderEntryLike {
  readonly options: {
    readonly id?: string
    readonly name?: string
    readonly disabled?: boolean | null
    readonly group?: boolean | null
  }
  readonly id: string
  readonly fiber?: { readonly state: number; readonly uid: number | null } | undefined
  update(options: Record<string, unknown>, create?: boolean, force?: boolean): Promise<void>
}

interface LoaderLike {
  entries(): Generator<LoaderEntryLike, void, void>
}

/** Every entry in the composed tree (root + nested bundle subtrees). */
export function loaderEntries(ctx: unknown): LoaderEntryLike[] {
  const loader = service<LoaderLike>(ctx, 'loader')
  if (loader === undefined || typeof loader.entries !== 'function') {
    throw new Error('ctx.loader is not available on this host')
  }
  return [...loader.entries()]
}

/**
 * Find the entry whose module specifier (`options.name`) or row id
 * (`options.id`) matches. Bundle patch rows keep their patch-file ids, so
 * `dsh-ear-service` resolves directly.
 */
export function findLoaderEntry(
  ctx: unknown,
  match: { name?: string; id?: string },
): LoaderEntryLike | undefined {
  return loaderEntries(ctx).find(
    (entry) =>
      (match.name !== undefined && entry.options.name === match.name) ||
      (match.id !== undefined && entry.options.id === match.id),
  )
}

/** `options.name` values of every mounted entry — diagnostics on failure. */
export function loaderEntryNames(ctx: unknown): string[] {
  return loaderEntries(ctx).map((entry) => `${entry.options.id ?? '?'} (${entry.options.name ?? '?'})`)
}

/**
 * Disable (`true`) or re-enable (`false`) one loader entry and await the
 * full lifecycle transition. Re-enable re-runs the plugin's `apply` — for
 * the service row that means a fresh composition (runtime + integration +
 * remote) and its eager cold re-registration pass.
 */
export async function setLoaderEntryDisabled(
  ctx: unknown,
  match: { name?: string; id?: string },
  disabled: boolean,
): Promise<LoaderEntryLike> {
  const entry = findLoaderEntry(ctx, match)
  if (entry === undefined) {
    throw new Error(
      `no loader entry matches ${JSON.stringify(match)}; mounted: ${loaderEntryNames(ctx).join(', ')}`,
    )
  }
  await entry.update({ disabled }, false, true)
  return entry
}
