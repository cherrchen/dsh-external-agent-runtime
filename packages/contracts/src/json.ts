/**
 * Lossless JSON value types used wherever data crosses a persistence or wire
 * boundary.
 *
 * @module @dsh-ear/contracts/json
 */

/** A JSON primitive. */
export type JsonPrimitive = string | number | boolean | null
/** Any lossless JSON value. */
export type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue }
/** A JSON object. */
export type JsonObject = { readonly [key: string]: JsonValue }

/** A JSON Schema document describing an object (the root of every tool input schema). */
export interface JsonSchemaObject {
  readonly type: 'object'
  readonly properties?: { readonly [key: string]: JsonValue }
  readonly required?: readonly string[]
  readonly additionalProperties?: boolean | JsonObject
  readonly [keyword: string]: JsonValue | undefined
}
