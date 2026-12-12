import { defineConfig } from 'vitest/config'
import { lowerStandardDecorators } from './scripts/lib/decorator-transform.mjs'

// The real-host lane (`tests/integration/`): boots a genuine DSH profile
// in-process. Opt-in via `pnpm test:host` — never part of `pnpm test`.
// The spec files themselves import no decorator-emitting sources, but the
// plugin is kept so a future spec may import workspace TS directly.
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
    include: ['tests/integration/**/*.spec.ts'],
    exclude: ['tests/**/fixtures/**', 'node_modules/**'],
    pool: 'forks',
    // One file, one fork, sequential `it`s: the suite owns a scratch
    // $DSH_HOME and two sequential host boots.
    fileParallelism: false,
    maxWorkers: 1,
    testTimeout: 300_000,
    hookTimeout: 600_000,
  },
})
