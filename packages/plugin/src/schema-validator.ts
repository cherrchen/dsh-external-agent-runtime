/**
 * The composition root's schema validator: ajv compiling contributed-tool
 * JSON Schemas into predicates over unknown input.
 *
 * Two dialects are served, selected by the schema's own `$schema` keyword:
 * draft 2020-12 (`ajv/dist/2020`) and draft-07 / no-`$schema` (default ajv).
 * Anything else is rejected as `INVALID_INPUT` — a schema we cannot honestly
 * evaluate must not silently pass contributed-tool inputs.
 *
 * `strict` mode makes ajv reject unknown keywords and ill-typed schemas at
 * compile time, which surfaces here as `INVALID_INPUT`; `allErrors` keeps
 * every violation so callers see the full picture in one pass.
 *
 * The exported surface deliberately names no `@dsh-ear/*` type: this file's
 * declaration output ships in the tarball, which must not reference the
 * workspace packages. The structural shapes below are exactly what
 * `SchemaValidatorPort` asks for, so the composition root assigns the result
 * without a cast.
 *
 * @module dsh-ear/schema-validator
 */

import { Ajv } from 'ajv'
import { Ajv2020 } from 'ajv/dist/2020.js'
import type { ValidateFunction } from 'ajv'
import { RuntimeError } from '@dsh-ear/contracts'

/** The compiled half of one schema: a predicate over unknown input. */
export type CompiledInputValidator = (
  value: unknown,
) => { valid: true } | { valid: false; errors: readonly string[] }

/** The validator surface the composition root hands to the runtime core. */
export interface PluginSchemaValidator {
  compile(schema: Record<string, unknown>): CompiledInputValidator
}

type AjvInstance = InstanceType<typeof Ajv>

const ajvDraft7 = new Ajv({ strict: true, allErrors: true })
const ajv2020 = new Ajv2020({ strict: true, allErrors: true })

/** Pick the dialect the schema declares; absent `$schema` means draft-07. */
function dialectOf(schema: Record<string, unknown>): AjvInstance {
  const declared = schema.$schema
  if (declared === undefined) return ajvDraft7
  if (typeof declared !== 'string') {
    throw new RuntimeError('INVALID_INPUT', 'schema $schema must be a string')
  }
  if (declared.includes('2020-12')) return ajv2020
  if (declared.includes('draft-07') || declared.includes('draft/07')) return ajvDraft7
  throw new RuntimeError('INVALID_INPUT', `unsupported JSON Schema dialect: ${declared}`)
}

function compileOne(ajv: AjvInstance, schema: Record<string, unknown>): ValidateFunction {
  try {
    return ajv.compile(schema)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new RuntimeError('INVALID_INPUT', `invalid tool input schema: ${detail}`)
  }
}

/**
 * @returns a {@link PluginSchemaValidator} backed by ajv (draft-07 and
 *   2020-12), throwing `INVALID_INPUT` for uncompilable schemas.
 */
export function createSchemaValidator(): PluginSchemaValidator {
  return {
    compile(schema: Record<string, unknown>): CompiledInputValidator {
      const ajv = dialectOf(schema)
      const validate = compileOne(ajv, schema)
      return (value: unknown) => {
        if (validate(value)) return { valid: true }
        const errors = (validate.errors ?? []).map((issue) => {
          const base =
            issue.instancePath === ''
              ? '$'
              : `$${issue.instancePath.replace(/\//g, '.').replace(/~1/g, '/').replace(/~0/g, '~')}`
          const missing = issue.params?.missingProperty
          if (issue.keyword === 'required' && typeof missing === 'string') {
            return `${base}.${missing}: required`
          }
          const additional = issue.params?.additionalProperty
          if (issue.keyword === 'additionalProperties' && typeof additional === 'string') {
            return `${base}.${additional}: additional property not allowed`
          }
          return `${base} ${issue.message ?? 'is invalid'}`
        })
        return { valid: false, errors }
      }
    },
  }
}
