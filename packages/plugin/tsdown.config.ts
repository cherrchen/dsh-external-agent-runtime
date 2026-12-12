/**
 * Two build faces, one package:
 *
 * - the **host** face (ESM, `platform: 'node'`) with every production package
 *   left external, because the host provides exactly one instance of each
 *   service-definition package and of cordis. The workspace packages
 *   `@dsh-ear/*` are inlined instead: they ship as TypeScript source and the
 *   published tarball must not reference them at runtime or in its `d.ts`;
 * - the **browser** face (CJS, `platform: 'browser'`) emitted as the module
 *   loader's closure factory — the only artifact shape the Web client accepts.
 *
 * The browser face's externals are exactly the module-table words the runtime
 * seeds. Everything else is inlined, so the plugin owns no runtime identity it
 * would have to share.
 *
 * @module tsdown.config
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, type UserConfig } from 'tsdown'
import { lowerStandardDecorators } from '../../scripts/lib/decorator-transform.mjs'

const PACKAGE_NAME = 'dsh-ear'

interface Manifest {
  dependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}

const manifest = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as Manifest

// Production packages stay external: the host provides exactly one instance of
// each service-definition package and of cordis, so bundling our own copy would
// fork the Service identity.
const productionPackages = new Set([
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.peerDependencies ?? {}),
  ...Object.keys(manifest.optionalDependencies ?? {}),
])

/**
 * Module-table specifiers the browser bundle may import at runtime. React and
 * cordis are shared identities the shell seeds; the client packages below are
 * provided by the composed client graph. Anything else — including this
 * package's own modules — is inlined.
 */
const CLIENT_EXTERNALS = new Set([
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
])

// Rolldown does not lower standard (TC39) decorators and Node cannot parse
// the emitted `@dec` syntax — the same gap the upstream harness closes with
// its `decoratorPlugin`. Lower decorators only in modules that carry the
// syntax (`@Remote` markers on the DSH Remote service) so every other module
// keeps the normal transform.
const typescriptModule = /^[^?]*\.[cm]?tsx?(?:\?|$)/

function standardDecoratorPlugin() {
  return {
    name: 'dsh-ear-standard-decorators',
    transform: {
      filter: { id: typescriptModule },
      handler(code: string, id: string) {
        const lowered = lowerStandardDecorators(code, id)
        if (lowered === undefined) return
        return { code: lowered.code, map: lowered.map }
      },
    },
  }
}

const hostConfig: UserConfig = {
  name: PACKAGE_NAME,
  entry: {
    index: 'src/index.ts',
    compat: 'src/compat.ts',
    service: 'src/service.ts',
  },
  tsconfig: 'tsconfig.host.json',
  outDir: 'lib',
  format: 'esm',
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
  deps: {
    neverBundle: (specifier: string) => productionPackages.has(packageName(specifier)),
    // `@dsh-ear/*` ship as TypeScript source inside this workspace: they are
    // inlined so the tarball never names them at runtime.
    alwaysBundle: (specifier: string) => specifier.startsWith('@dsh-ear/'),
  },
  plugins: [standardDecoratorPlugin()],
}

/**
 * The module loader ships `lib/client.js` alone — sibling assets are never
 * fetched — so the CSS `@tsdown/css` extracts to `lib/style.css` has to live
 * inside the closure instead. This post-build step appends a guarded
 * `<style data-plugin-css>` injector (the same shape upstream client bundles
 * emit) and removes the extracted file. Appending after the factory keeps
 * the emitted sourcemap valid for the whole bundle body.
 */
function inlineClientCssPlugin() {
  const outDir = fileURLToPath(new URL('./lib/', import.meta.url))
  const cssPath = `${outDir}style.css`
  const jsPath = `${outDir}client.js`
  return {
    name: 'dsh-ear-inline-client-css',
    writeBundle() {
      if (!existsSync(cssPath) || !existsSync(jsPath)) return
      const css = readFileSync(cssPath, 'utf8')
      const code = readFileSync(jsPath, 'utf8')
      const injector =
        ';(() => {\n' +
        "\tif (typeof document === 'undefined') return;\n" +
        `\tconst tagId = ${JSON.stringify(PACKAGE_NAME)};\n` +
        "\tif (document.querySelector('style[data-plugin-css=' + JSON.stringify(tagId) + ']') !== null) return;\n" +
        "\tconst tag = document.createElement('style');\n" +
        `\ttag.dataset.plugin = ${JSON.stringify(PACKAGE_NAME)};\n` +
        '\ttag.dataset.pluginCss = tagId;\n' +
        `\ttag.textContent = ${JSON.stringify(css)};\n` +
        '\tdocument.head.appendChild(tag);\n' +
        '})();\n'
      const marker = '//# sourceMappingURL='
      const at = code.lastIndexOf(marker)
      const next = at === -1 ? `${code}\n${injector}` : `${code.slice(0, at)}${injector}${code.slice(at)}`
      writeFileSync(jsPath, next)
      rmSync(cssPath)
    },
  }
}

const clientConfig: UserConfig = {
  name: `${PACKAGE_NAME}/client`,
  entry: { client: 'src/client/index.ts' },
  tsconfig: 'tsconfig.client.json',
  outDir: 'lib',
  format: 'cjs',
  platform: 'browser',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  sourcemap: true,
  clean: false,
  deps: {
    neverBundle: (specifier: string) => CLIENT_EXTERNALS.has(specifier),
    alwaysBundle: (specifier: string) => !CLIENT_EXTERNALS.has(specifier),
  },
  plugins: [standardDecoratorPlugin(), inlineClientCssPlugin()],
  // Browser bundles inline libraries that probe the bundler's environment
  // variables; the substitutions keep the closure factory from throwing on a
  // bare `process` or `import.meta` reference.
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
    'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
  },
  outputOptions: {
    entryFileNames: 'client.js',
    // The module loader's contract: a factory registered under the exact
    // package name, with a synchronous `require` for the module table.
    banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(PACKAGE_NAME)}, factory: (require) => {`,
    footer: 'return module.exports; } });',
    intro: 'var module = { exports: {} }; var exports = module.exports;',
  },
}

export default defineConfig([hostConfig, clientConfig])

function packageName(specifier: string): string {
  if (!specifier.startsWith('@')) return specifier.split('/')[0] ?? specifier
  return specifier.split('/').slice(0, 2).join('/')
}
