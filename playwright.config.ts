import { defineConfig } from '@playwright/test'

/**
 * Browser E2E lane (`pnpm test:e2e`, opt-in — never part of `pnpm test`).
 *
 * Each spec boots a REAL DSH `web` profile in-process (same machinery as
 * `pnpm test:host`) and drives it with Chromium. One worker, sequential —
 * the suite owns a scratch `$DSH_HOME` like the host lane.
 *
 * Artifacts (screenshots, traces) land under
 * `artifacts/e2e/<YYYY-MM-DD>/` — gitignored, referenced from docs.
 */
const artifactsDir = process.env.E2E_ARTIFACT_DIR ?? `artifacts/e2e/${new Date().toISOString().slice(0, 10)}`
process.env.E2E_ARTIFACT_DIR = artifactsDir

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.ts',
  timeout: 600_000,
  workers: 1,
  retries: 0,
  outputDir: `${artifactsDir}/playwright-output`,
  reporter: [['list']],
  use: {
    // Deterministic English copy — the plugin registers zh + en and the
    // browser locale picks en-US here.
    locale: 'en-US',
    viewport: { width: 1440, height: 900 },
    trace: 'on',
    screenshot: 'only-on-failure',
  },
})
