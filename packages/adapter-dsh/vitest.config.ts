import { defineConfig } from 'vitest/config'
import { lowerStandardDecorators } from '../../scripts/lib/decorator-transform.mjs'

// Directory projects do not inherit the root config's plugins, so the
// decorator lowering `src/remote.ts` needs (`@Remote` markers) lives here.
// Vite does not lower standard (TC39) decorators and Node cannot parse the
// emitted `@dec` syntax.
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
})
