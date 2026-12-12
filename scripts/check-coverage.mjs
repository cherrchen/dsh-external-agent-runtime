/**
 * coverage:check — the non-regression gate over `coverage/coverage-summary.json`.
 *
 * `pnpm test:coverage` (vitest + @vitest/coverage-v8, `all: true`) writes one
 * json-summary where every measured file carries `lines`/`branches`/
 * `functions` `{ total, covered, pct }`. `coverage-baseline.json` freezes the
 * floors this repository has already earned:
 *
 * ```json
 * {
 *   "packages": { "<package-name>": { "lines": 0, "branches": 0, "functions": 0 } },
 *   "modules":  { "packages/<dir>/src/<file>.ts": { "lines": 0, "branches": 0, "functions": 0 } }
 * }
 * ```
 *
 * Three comparisons, all fail-closed:
 *
 * - every measured package must have a baseline entry, and every baseline
 *   package must be measured — a package cannot appear or vanish silently;
 * - a package's aggregate percentage (covered/total across its files, per
 *   metric) must not drop below its floor;
 * - every module listed in the baseline must appear in the summary and stay
 *   at or above its own floors — a module that disappears from the report is
 *   a failure, not a pass.
 *
 * Floors are integers (percent). Seed new modules at `0`; raise them as real
 * coverage lands.
 *
 * @module scripts/check-coverage
 */

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SUMMARY_PATH = join(REPO_ROOT, 'coverage', 'coverage-summary.json')
const BASELINE_PATH = join(REPO_ROOT, 'coverage-baseline.json')
const METRICS = ['lines', 'branches', 'functions']
/** A measured source file inside a workspace package. */
const PACKAGE_FILE = /(?:^|[/\\])packages[/\\]([^/\\]+)[/\\]src[/\\](.+)$/

/** The percentage one metric reports, or undefined when absent. */
function pctOf(entry, metric) {
  const block = entry?.[metric]
  return typeof block?.pct === 'number' ? block.pct : undefined
}

/** Aggregate covered/total across files for one package and metric. */
function aggregate(files, metric) {
  let covered = 0
  let total = 0
  for (const file of files) {
    const block = file.entry[metric]
    if (block === undefined || typeof block.total !== 'number') continue
    covered += block.covered ?? 0
    total += block.total
  }
  return total === 0 ? 100 : (covered / total) * 100
}

/** Normalize a coverage-summary key to a repo-relative posix path. */
function repoPath(key, root) {
  const absolute = resolve(key)
  const rel = absolute.startsWith(root) ? absolute.slice(root.length) : absolute
  return rel
    .replace(/^[/\\]+/, '')
    .split('\\')
    .join('/')
}

/**
 * Compare the coverage summary against the baseline.
 * @param summary - parsed coverage-summary.json.
 * @param baseline - parsed coverage-baseline.json.
 * @param root - repo root used to normalize summary keys.
 * @returns the failure messages; empty means coverage holds.
 */
export function checkCoverage(summary, baseline, root = REPO_ROOT) {
  const failures = []

  // Group measured files by workspace package directory.
  const byPackage = new Map()
  const moduleEntries = new Map()
  for (const [key, entry] of Object.entries(summary)) {
    if (key === 'total') continue
    const rel = repoPath(key, root)
    const match = PACKAGE_FILE.exec(rel)
    if (match === null) continue
    const [, dir, rest] = match
    const moduleKey = `packages/${dir}/src/${rest}`
    if (!byPackage.has(dir)) byPackage.set(dir, [])
    byPackage.get(dir).push({ key: moduleKey, entry })
    moduleEntries.set(moduleKey, entry)
  }

  const baselinePackages = baseline.packages ?? {}
  const baselineModules = baseline.modules ?? {}

  // Every measured package needs a baseline entry and vice versa.
  const measuredDirs = new Set(byPackage.keys())
  for (const dir of measuredDirs) {
    if (!(dir in baselinePackages)) {
      failures.push(`package packages/${dir} is measured but has no coverage-baseline.json entry`)
    }
  }
  for (const dir of Object.keys(baselinePackages)) {
    if (!measuredDirs.has(dir)) {
      failures.push(`coverage-baseline.json lists packages/${dir} but no measured files were reported`)
    }
  }

  // Package-level floors: aggregate covered/total per metric.
  for (const [dir, floors] of Object.entries(baselinePackages)) {
    const files = byPackage.get(dir) ?? []
    for (const metric of METRICS) {
      const floor = floors[metric]
      if (typeof floor !== 'number') continue
      const measured = aggregate(files, metric)
      if (measured + 1e-9 < floor) {
        failures.push(
          `packages/${dir} ${metric} coverage ${measured.toFixed(2)}% is below the baseline floor ${floor}%`,
        )
      }
    }
  }

  // Module-level floors, fail-closed on disappearance.
  for (const [moduleKey, floors] of Object.entries(baselineModules)) {
    const entry = moduleEntries.get(moduleKey)
    if (entry === undefined) {
      failures.push(`${moduleKey} is listed in coverage-baseline.json but missing from the coverage summary`)
      continue
    }
    for (const metric of METRICS) {
      const floor = floors[metric]
      if (typeof floor !== 'number') continue
      const measured = pctOf(entry, metric)
      if (measured === undefined) {
        failures.push(`${moduleKey} reports no ${metric} coverage`)
      } else if (measured + 1e-9 < floor) {
        failures.push(
          `${moduleKey} ${metric} coverage ${measured.toFixed(2)}% is below the baseline floor ${floor}%`,
        )
      }
    }
  }

  return failures
}

function main() {
  if (!existsSync(SUMMARY_PATH)) {
    console.error(`[coverage:check] ${SUMMARY_PATH} not found — run \`pnpm test:coverage\` first`)
    process.exit(2)
  }
  if (!existsSync(BASELINE_PATH)) {
    console.error(`[coverage:check] ${BASELINE_PATH} not found`)
    process.exit(2)
  }
  const summary = JSON.parse(readFileSync(SUMMARY_PATH, 'utf8'))
  const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
  const failures = checkCoverage(summary, baseline)
  if (failures.length > 0) {
    for (const failure of failures) console.error(`[coverage:check] FAIL ${failure}`)
    console.error(`[coverage:check] ${failures.length} regression(s)`)
    process.exit(1)
  }
  console.log('[coverage:check] coverage holds at or above every baseline floor')
}

// `tests/` may import checkCoverage; run the CLI only when invoked directly.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
