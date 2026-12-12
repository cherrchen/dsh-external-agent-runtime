/**
 * arch:check — the workspace boundary gate.
 *
 * The runtime framework is hexagonal: `contracts` is pure types, `core` knows
 * only contracts, `testing` knows contracts+core, adapters know contracts+core
 * and never each other, and the publishable `plugin` composition root may
 * consume any of them. None of that is enforceable by review alone, so this
 * script extracts EVERY module specifier in every package source file with
 * the TypeScript compiler API and judges each one against
 * `architecture.rules.json`:
 *
 * - `allowed-workspace-deps` — which workspace packages a package may import
 *   (`"*"` allows any). Deep imports into a workspace package
 *   (`@dsh-ear/x/sub`) and relative imports that escape the package's own root
 *   are always violations: the package entry point is the only seam.
 * - `forbidden-external-prefixes` — specifier prefixes a package must never
 *   touch (the DSH/Cordis/ACP/MCP surfaces and the process/network builtins
 *   that would break the hexagon).
 * - `undeclared-dependency` — every bare specifier must be declared in the
 *   importing package's manifest. Workspace packages (`@dsh-ear/*`) ship as
 *   TypeScript source and are inlined into the publishable bundle at build
 *   time, so they may be declared in `devDependencies`; every other bare
 *   specifier in `src/` must be a runtime dependency (`dependencies`,
 *   `peerDependencies` or `optionalDependencies`) — a dev-only dependency
 *   leaking into shipped source is exactly what this catches. `node:` builtins
 *   need no declaration.
 * - `workspace-cycle` — the declared workspace dependency graph must be acyclic.
 *
 * The checker is importable: `checkWorkspace(rootDir)` returns the violation
 * list so `tests/architecture/` can point it at fixture mini-workspaces.
 *
 * @module scripts/check-architecture
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const RULES_FILE = 'architecture.rules.json'
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts'])
const DEPENDENCY_FIELDS = ['dependencies', 'peerDependencies', 'optionalDependencies']
/** Fields that also satisfy a workspace-package import (bundled at build time). */
const WORKSPACE_DEPENDENCY_FIELDS = [...DEPENDENCY_FIELDS, 'devDependencies']

/** One broken boundary. */
export class ArchitectureViolation extends Error {
  constructor(rule, packageName, file, message, specifier) {
    super(message)
    this.name = 'ArchitectureViolation'
    /** The rule that fired, e.g. `allowed-workspace-deps`. */
    this.rule = rule
    /** The package whose source contains the specifier. */
    this.packageName = packageName
    /** Repo-relative file the specifier was found in. */
    this.file = file
    /** The offending specifier, when the violation is about one. */
    this.specifier = specifier
  }
}

/** Read one package manifest; returns undefined for a non-package directory. */
function readManifest(dir) {
  const path = join(dir, 'package.json')
  if (!existsSync(path)) return undefined
  return JSON.parse(readFileSync(path, 'utf8'))
}

/** Every `packages/<dir>` that carries a package.json, keyed by package name. */
function workspacePackages(root) {
  const packagesDir = join(root, 'packages')
  const found = new Map()
  if (!existsSync(packagesDir)) return found
  for (const entry of readdirSync(packagesDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (!entry.isDirectory()) continue
    const manifest = readManifest(join(packagesDir, entry.name))
    if (manifest === undefined || typeof manifest.name !== 'string') continue
    found.set(manifest.name, {
      name: manifest.name,
      dir: join(packagesDir, entry.name),
      manifest,
    })
  }
  return found
}

/** All dependency names a manifest declares in the given fields. */
function declaredIn(manifest, fields) {
  const names = new Set()
  for (const field of fields) {
    const table = manifest[field]
    if (table === null || typeof table !== 'object') continue
    for (const name of Object.keys(table)) names.add(name)
  }
  return names
}

/** Workspace-package names referenced by a manifest's dependency fields. */
function workspaceDepsOf(manifest, packages) {
  const names = new Set()
  for (const field of [...DEPENDENCY_FIELDS, 'devDependencies']) {
    const table = manifest[field]
    if (table === null || typeof table !== 'object') continue
    for (const name of Object.keys(table)) {
      if (packages.has(name)) names.add(name)
    }
  }
  return names
}

/** Every source file under `packages/<dir>/src`, recursively. */
function sourceFiles(dir) {
  const found = []
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') continue
        walk(path)
      } else if (entry.isFile() && SOURCE_EXTENSIONS.has(entry.name.slice(entry.name.lastIndexOf('.')))) {
        if (!entry.name.endsWith('.d.ts')) found.push(path)
      }
    }
  }
  walk(dir)
  return found.sort()
}

function scriptKindOf(path) {
  return path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
}

/**
 * Every module specifier one source file names: static imports, re-exports,
 * `import x = require()`, dynamic `import()` and CommonJS `require()`.
 * @param path - absolute file path.
 * @returns the specifier strings, in source order.
 */
export function specifiersOf(path) {
  const text = readFileSync(path, 'utf8')
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, scriptKindOf(path))
  const specifiers = []
  const literal = (node) => (node !== undefined && ts.isStringLiteral(node) ? node.text : undefined)
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      const specifier = literal(node.moduleSpecifier)
      if (specifier !== undefined) specifiers.push(specifier)
    } else if (ts.isExportDeclaration(node)) {
      const specifier = literal(node.moduleSpecifier)
      if (specifier !== undefined) specifiers.push(specifier)
    } else if (ts.isImportEqualsDeclaration(node)) {
      const reference = node.moduleReference
      if (ts.isExternalModuleReference(reference)) {
        const specifier = literal(reference.expression)
        if (specifier !== undefined) specifiers.push(specifier)
      }
    } else if (ts.isCallExpression(node)) {
      const [first] = node.arguments
      const specifier = literal(first)
      if (specifier === undefined) {
        ts.forEachChild(node, visit)
        return
      }
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) specifiers.push(specifier)
      else if (ts.isIdentifier(node.expression) && node.expression.text === 'require')
        specifiers.push(specifier)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return specifiers
}

/** The package part of a bare specifier: `a/b/c` → `a`, `@s/b/c` → `@s/b`. */
function packageNameOf(specifier) {
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? specifier)
}

/** The subpath remainder of a bare specifier, or undefined for the entry point. */
function subpathOf(specifier) {
  const parts = specifier.split('/')
  const consumed = specifier.startsWith('@') ? 2 : 1
  return parts.length > consumed ? `/${parts.slice(consumed).join('/')}` : undefined
}

/** Whether `inner` is `outer` itself or lives beneath it. */
function inside(inner, outer) {
  const rel = relative(outer, inner)
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && rel !== '..')
}

/**
 * Whether a specifier falls under a forbidden prefix. Prefixes are
 * package-boundary aware: `cordis` covers `cordis` and `cordis/x` but not the
 * unrelated `cordis-plugin-timer`; a trailing `/` or `:` in the prefix already
 * carries its own boundary.
 */
function matchesPrefix(specifier, prefix) {
  if (specifier === prefix) return true
  const boundary = prefix.endsWith('/') || prefix.endsWith(':') ? prefix : `${prefix}/`
  return specifier.startsWith(boundary)
}

/** Judge every specifier of one package's sources against the rules. */
function checkPackageSources(pkg, packages, rules, root, violations) {
  const rule = rules.packages?.[pkg.name] ?? { allowedWorkspaceDeps: [], forbiddenExternalPrefixes: [] }
  const allowed = new Set(rule.allowedWorkspaceDeps ?? [])
  const allowAnyWorkspace = allowed.has('*')
  const forbidden = rule.forbiddenExternalPrefixes ?? []
  const runtimeDeps = declaredIn(pkg.manifest, DEPENDENCY_FIELDS)
  const allDeps = declaredIn(pkg.manifest, WORKSPACE_DEPENDENCY_FIELDS)
  const srcRoot = join(pkg.dir, 'src')
  if (!existsSync(srcRoot)) return

  for (const file of sourceFiles(srcRoot)) {
    const rel = relative(root, file).split(sep).join('/')
    for (const specifier of specifiersOf(file)) {
      const fail = (ruleName, message) =>
        violations.push(new ArchitectureViolation(ruleName, pkg.name, rel, message, specifier))

      if (specifier.startsWith('./') || specifier.startsWith('../')) {
        const resolved = resolve(dirname(file), specifier)
        if (!inside(resolved, pkg.dir)) {
          fail(
            'relative-escape',
            `${pkg.name}: ${specifier} escapes the package root — import the workspace package by name instead`,
          )
        }
        continue
      }

      if (specifier.startsWith('node:')) {
        for (const prefix of forbidden) {
          if (matchesPrefix(specifier, prefix)) {
            fail('forbidden-external', `${pkg.name}: ${specifier} matches forbidden prefix ${prefix}`)
          }
        }
        continue
      }

      const depName = packageNameOf(specifier)
      if (packages.has(depName)) {
        if (depName === pkg.name) continue
        if (!allowAnyWorkspace && !allowed.has(depName)) {
          fail(
            'allowed-workspace-deps',
            `${pkg.name}: ${specifier} — ${depName} is not in allowedWorkspaceDeps`,
          )
          continue
        }
        if (subpathOf(specifier) !== undefined) {
          fail(
            'deep-import',
            `${pkg.name}: ${specifier} — workspace packages are imported by entry point only`,
          )
        }
        if (!allDeps.has(depName)) {
          fail(
            'undeclared-dependency',
            `${pkg.name}: ${specifier} — workspace package ${depName} is not declared in package.json`,
          )
        }
        continue
      }

      for (const prefix of forbidden) {
        if (matchesPrefix(specifier, prefix)) {
          fail('forbidden-external', `${pkg.name}: ${specifier} matches forbidden prefix ${prefix}`)
        }
      }
      if (!allDeps.has(depName)) {
        fail(
          'undeclared-dependency',
          `${pkg.name}: ${specifier} is not declared in package.json dependencies/peerDependencies`,
        )
      } else if (!runtimeDeps.has(depName)) {
        fail(
          'undeclared-dependency',
          `${pkg.name}: ${specifier} is only in devDependencies — src/ may not depend on dev-only packages`,
        )
      }
    }
  }
}

/** Depth-first cycle search over the declared workspace dependency graph. */
function findCycles(packages) {
  const graph = new Map()
  for (const pkg of packages.values()) graph.set(pkg.name, [...workspaceDepsOf(pkg.manifest, packages)])
  const cycles = []
  const state = new Map() // 0=unvisited, 1=in stack, 2=done
  const stack = []
  const visit = (name) => {
    state.set(name, 1)
    stack.push(name)
    for (const dep of graph.get(name) ?? []) {
      const depState = state.get(dep) ?? 0
      if (depState === 1) {
        const start = stack.indexOf(dep)
        cycles.push([...stack.slice(start), dep])
      } else if (depState === 0) {
        visit(dep)
      }
    }
    stack.pop()
    state.set(name, 2)
  }
  for (const name of graph.keys()) {
    if ((state.get(name) ?? 0) === 0) visit(name)
  }
  return cycles
}

/**
 * Check one workspace root (a directory containing `packages/` and
 * `architecture.rules.json`).
 * @param root - the workspace root to check.
 * @returns the violations found; empty means the boundaries hold.
 */
export function checkWorkspace(root) {
  const rulesPath = join(root, RULES_FILE)
  if (!existsSync(rulesPath)) {
    throw new Error(`${RULES_FILE} not found at ${root}`)
  }
  const rules = JSON.parse(readFileSync(rulesPath, 'utf8'))
  const packages = workspacePackages(root)
  const violations = []

  for (const pkg of packages.values()) checkPackageSources(pkg, packages, rules, root, violations)

  for (const cycle of findCycles(packages)) {
    violations.push(
      new ArchitectureViolation(
        'workspace-cycle',
        cycle[0],
        '(workspace)',
        `workspace dependency cycle: ${cycle.join(' -> ')}`,
      ),
    )
  }

  return violations
}

function main() {
  const args = process.argv.slice(2)
  const rootIndex = args.indexOf('--root')
  const root =
    rootIndex === -1 ? resolve(fileURLToPath(new URL('..', import.meta.url))) : resolve(args[rootIndex + 1])
  const json = args.includes('--json')

  let violations
  try {
    violations = checkWorkspace(root)
  } catch (error) {
    console.error(`[arch:check] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(2)
  }

  if (json) {
    console.log(
      JSON.stringify(
        violations.map((v) => ({
          rule: v.rule,
          package: v.packageName,
          file: v.file,
          specifier: v.specifier,
          message: v.message,
        })),
        null,
        2,
      ),
    )
  } else if (violations.length === 0) {
    console.log('[arch:check] workspace boundaries hold')
  } else {
    for (const violation of violations) {
      console.error(`[arch:check] ${violation.rule}: ${violation.file}: ${violation.message}`)
    }
    console.error(`[arch:check] ${violations.length} violation(s)`)
  }
  if (violations.length > 0) process.exit(1)
}

// `tests/architecture` imports checkWorkspace; run the CLI only when invoked
// directly.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
