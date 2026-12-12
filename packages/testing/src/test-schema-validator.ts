/**
 * A deliberately minimal {@link SchemaValidatorPort} for tests: object type,
 * `required`, `properties` with primitive `type` (`string`, `number`,
 * `integer`, `boolean`, `null`), `additionalProperties: false`, and recursive
 * `additionalProperties` schemas. It is NOT a JSON Schema implementation —
 * the production validator (ajv) arrives with the MCP bridge milestone.
 *
 * @module @dsh-ear/testing/test-schema-validator
 */

import { RuntimeError } from '@dsh-ear/contracts'
import type { JsonObject, JsonSchemaObject, JsonValue } from '@dsh-ear/contracts'
import type { CompiledSchema, SchemaValidatorPort } from '@dsh-ear/core'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function typeMatches(declared: string, value: unknown): boolean {
  switch (declared) {
    case 'string':
      return typeof value === 'string'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'null':
      return value === null
    default:
      return true
  }
}

function validateNode(schema: JsonValue, value: unknown, path: string, errors: string[]): void {
  if (!isPlainObject(schema)) return
  const type = schema.type
  if (typeof type === 'string' && !typeMatches(type, value)) {
    errors.push(`${path}: expected ${type}`)
    return
  }
  if (type !== 'object' && type !== undefined) return
  if (!isPlainObject(value)) {
    errors.push(`${path}: expected object`)
    return
  }
  const properties = isPlainObject(schema.properties) ? schema.properties : {}
  const required = Array.isArray(schema.required) ? schema.required : []
  for (const key of required) {
    if (typeof key === 'string' && !(key in value)) {
      errors.push(`${path}.${key}: required`)
    }
  }
  const additional = schema.additionalProperties
  for (const [key, item] of Object.entries(value)) {
    const childPath = path === '$' ? `$.${key}` : `${path}.${key}`
    if (key in properties) {
      validateNode(properties[key] as JsonValue, item, childPath, errors)
    } else if (additional === false) {
      errors.push(`${childPath}: additional property not allowed`)
    } else if (isPlainObject(additional)) {
      validateNode(additional as JsonObject, item, childPath, errors)
    }
  }
}

/**
 * @returns a {@link SchemaValidatorPort} implementing the minimal semantics
 *   described in the module doc. Test-only.
 */
export function createTestSchemaValidator(): SchemaValidatorPort {
  return {
    compile(schema: JsonSchemaObject): CompiledSchema {
      if (schema.type !== 'object') {
        throw new RuntimeError('INVALID_INPUT', 'test validator only supports object schemas')
      }
      return (value: unknown) => {
        const errors: string[] = []
        validateNode(schema as JsonObject, value, '$', errors)
        return errors.length === 0 ? { valid: true } : { valid: false, errors }
      }
    },
  }
}
