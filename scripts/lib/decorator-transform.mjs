/**
 * Shared standard-decorator lowering for the repo's transform pipelines.
 *
 * Vite (vitest) and rolldown (tsdown) do not lower TC39 decorators, and Node
 * cannot parse the emitted `@dec` syntax — the same gap the upstream harness
 * closes with its `decoratorPlugin`/`standardDecoratorPlugin` pair. This
 * module is the single implementation both plugin shapes wrap; it only
 * touches modules that actually carry decorator syntax.
 */

import ts from 'typescript'

const decoratorSyntax = /^\s*@[A-Za-z_$][\w$]*/m
const typescriptModule = /^[^?]*\.[cm]?tsx?(?:\?|$)/

/**
 * Lower standard decorators in one module's source.
 * @param {string} code - module source.
 * @param {string} id - module id (path plus optional query).
 * @returns {{ code: string, map: string } | undefined} transpiled output, or
 *   `undefined` when the module is not TypeScript or carries no decorators.
 */
export function lowerStandardDecorators(code, id) {
  if (!typescriptModule.test(id) || !decoratorSyntax.test(code)) return undefined
  const file = id.replace(/\?.*$/su, '')
  const result = ts.transpileModule(code, {
    fileName: file,
    compilerOptions: {
      target: ts.ScriptTarget.ES2024,
      module: ts.ModuleKind.ESNext,
      ...(file.endsWith('x') ? { jsx: ts.JsxEmit.ReactJSX } : {}),
      sourceMap: true,
    },
  })
  return {
    code: result.outputText
      .replace(
        /^(\s*)(__esDecorate\()/gmu,
        '$1/* v8 ignore next -- compiler-synthetic decorator accessors have no source behavior */ $2',
      )
      .replace(/\n?\/\/# sourceMappingURL=.*$/u, '\n'),
    map: result.sourceMapText,
  }
}
