/**
 * sync-mcp-proxy — ship the tool-bridge-mcp stdio proxy inside this tarball.
 *
 * `packages/tool-bridge-mcp` owns the single source of
 * `bin/mcp-stdio-proxy.mjs`; the composed plugin spawns it by absolute path
 * for `stdio` tool endpoints, so the packed artifact must carry a copy under
 * its own `bin/`. This script refreshes that copy at build time — the file is
 * generated output, never edited by hand (see `.gitignore`).
 *
 * @module scripts/sync-mcp-proxy
 */

import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** This package's root (this file lives in `scripts/`). */
const PACKAGE_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const SOURCE = resolve(PACKAGE_ROOT, '../tool-bridge-mcp/bin/mcp-stdio-proxy.mjs')
const TARGET = resolve(PACKAGE_ROOT, 'bin/mcp-stdio-proxy.mjs')

mkdirSync(dirname(TARGET), { recursive: true })
copyFileSync(SOURCE, TARGET)
console.log(`[sync-mcp-proxy] ${SOURCE} -> ${TARGET}`)
