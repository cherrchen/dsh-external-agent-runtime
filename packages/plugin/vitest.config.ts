import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { lowerStandardDecorators } from '../../scripts/lib/decorator-transform.mjs'

// Directory projects do not inherit the root config's plugins. The plugin
// specs import `src/service.ts`, which pulls `@dsh-ear/adapter-dsh` source —
// including `remote.ts`'s `@Remote` decorators, which Vite does not lower and
// Node cannot parse.
export default defineConfig({
  plugins: [
    {
      name: 'dsh-ear-standard-decorators',
      enforce: 'pre' as const,
      transform(code: string, id: string) {
        return lowerStandardDecorators(code, id)
      },
    },
  ],
  resolve: {
    alias: {
      // The published primitives package keeps its runtime libraries inside
      // the composed web client's module table, so its lib cannot be imported
      // under plain node. The client-entry spec only evaluates the module
      // graph — see test/support/ui-primitives-stub.ts.
      '@deepseek-ai/dsh-client-ui-primitives': fileURLToPath(
        new URL('./test/support/ui-primitives-stub.ts', import.meta.url),
      ),
    },
  },
})
