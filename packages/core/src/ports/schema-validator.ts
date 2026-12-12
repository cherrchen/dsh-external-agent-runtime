/**
 * Schema Validator Port: JSON Schema validation for contributed-tool inputs.
 * Lives behind a port so the core stays free of third-party dependencies.
 *
 * @module @dsh-ear/core/ports/schema-validator
 */

import type { JsonSchemaObject } from '@dsh-ear/contracts'

/** A compiled validator for one schema. */
export type CompiledSchema = (value: unknown) => { valid: true } | { valid: false; errors: readonly string[] }

/** Schema Validator Port. */
export interface SchemaValidatorPort {
  /**
   * Compile one schema.
   * @throws RuntimeError `INVALID_INPUT` when the schema itself is invalid.
   */
  compile(schema: JsonSchemaObject): CompiledSchema
}
