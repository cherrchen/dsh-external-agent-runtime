import { defineConfig } from 'vitest/config'
import { lowerStandardDecorators } from './scripts/lib/decorator-transform.mjs'

// Vite does not lower standard (TC39) decorators and Node cannot parse the
// emitted `@dec` syntax. This covers the `repo` project (tests/**); each
// package project that needs it carries the same plugin in its own
// vitest.config because directory projects do not inherit root plugins.
function standardDecoratorPlugin() {
  return {
    name: 'dsh-ear-standard-decorators',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      return lowerStandardDecorators(code, id)
    },
  }
}

export default defineConfig({
  plugins: [standardDecoratorPlugin()],
  test: {
    // Every workspace package contributes its own spec files under its root
    // (packages/plugin keeps them in test/); the repository-level suites —
    // today the architecture boundary tests — run as the `repo` project.
    projects: [
      'packages/*',
      {
        test: {
          name: 'repo',
          include: ['tests/**/*.spec.ts'],
          // tests/integration boots a real DSH profile — the opt-in
          // `pnpm test:host` lane (vitest.host.config.ts), never `pnpm test`.
          // tests/e2e drives a real browser — the opt-in `pnpm test:e2e`
          // lane (playwright.config.ts), never `pnpm test`.
          exclude: ['tests/**/fixtures/**', 'tests/integration/**', 'tests/e2e/**'],
        },
      },
    ],
    exclude: ['node_modules/**'],
    pool: 'forks',
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      reporter: ['json-summary', 'text'],
      reportsDirectory: 'coverage',
      include: ['packages/*/src/**/*.ts'],
      exclude: ['**/*.d.ts'],
      all: true,
    },
  },
})
