/**
 * Shared package-path fixture.
 *
 * @module test/support/package-root
 */

import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** This package's root (this file lives in `test/support/`). */
export const PACKAGE_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))
