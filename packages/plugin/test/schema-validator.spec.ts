/**
 * Unit tests for `createSchemaValidator`: the composition root's ajv-backed
 * JSON-Schema validator — draft-07 (default / explicit `$schema`) and
 * draft 2020-12 dialects, strict-mode compile failures surfaced as
 * `INVALID_INPUT`, and per-property violation reporting.
 */

import { describe, expect, it } from 'vitest'
import { RuntimeError } from '@dsh-ear/contracts'
import { createSchemaValidator } from '../src/schema-validator.ts'

const validator = createSchemaValidator()

describe('createSchemaValidator().compile — draft-07', () => {
  it('accepts a plain object schema and reports type mismatches per property', () => {
    const check = validator.compile({
      type: 'object',
      properties: {
        name: { type: 'string' },
        count: { type: 'integer' },
        score: { type: 'number' },
        flag: { type: 'boolean' },
        nothing: { type: 'null' },
      },
    })
    expect(check({ name: 'a', count: 1, score: 1.5, flag: true, nothing: null })).toEqual({
      valid: true,
    })
    const bad = check({ name: 1, count: 1.5, score: 'x', flag: 0, nothing: 'y' })
    expect(bad.valid).toBe(false)
    if (!bad.valid) {
      expect(bad.errors.length).toBe(5)
      expect(bad.errors.join('\n')).toContain('$.name must be string')
      expect(bad.errors.join('\n')).toContain('$.count must be integer')
      expect(bad.errors.join('\n')).toContain('$.nothing must be null')
    }
  })

  it('enforces required keys and reports their paths', () => {
    const check = validator.compile({
      type: 'object',
      required: ['a'],
      properties: { a: { type: 'string' } },
    })
    const result = check({})
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.errors).toContain('$.a: required')
    }
  })

  it('rejects the root value when it is not an object', () => {
    const check = validator.compile({ type: 'object', properties: {} })
    expect(check('nope').valid).toBe(false)
    expect(check([1, 2]).valid).toBe(false)
    expect(check(null).valid).toBe(false)
  })

  it('rejects additional properties when additionalProperties is false', () => {
    const check = validator.compile({
      type: 'object',
      properties: { known: { type: 'string' } },
      additionalProperties: false,
    })
    const result = check({ known: 'ok', extra: 1 })
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.errors).toContain('$.extra: additional property not allowed')
    }
  })

  it('validates additional properties against a nested schema', () => {
    const check = validator.compile({
      type: 'object',
      properties: {},
      additionalProperties: {
        type: 'object',
        required: ['id'],
        properties: { id: { type: 'string' } },
      },
    })
    expect(check({ first: { id: 'x' } })).toEqual({ valid: true })
    expect(check({ first: { id: 1 }, second: {} }).valid).toBe(false)
  })

  it('descends into declared properties recursively', () => {
    const check = validator.compile({
      type: 'object',
      properties: {
        nested: {
          type: 'object',
          properties: { leaf: { type: 'boolean' } },
          required: ['leaf'],
        },
      },
    })
    const bad = check({ nested: { leaf: 'yes' } })
    expect(bad.valid).toBe(false)
    if (!bad.valid) {
      expect(bad.errors.join('\n')).toContain('$.nested.leaf must be boolean')
    }
  })

  it('honours an explicit draft-07 $schema declaration', () => {
    const check = validator.compile({
      $schema: 'http://json-schema.org/draft-07/schema#',
      type: 'object',
      properties: { n: { type: 'number' } },
    })
    expect(check({ n: 1 })).toEqual({ valid: true })
    expect(check({ n: 'x' }).valid).toBe(false)
  })

  it('tolerates missing properties/required declarations', () => {
    const check = validator.compile({ type: 'object' })
    expect(check({ whatever: [1, { deep: true }] })).toEqual({ valid: true })
  })
})

describe('createSchemaValidator().compile — draft 2020-12', () => {
  it('supports $defs and $ref', () => {
    const check = validator.compile({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: { item: { $ref: '#/$defs/thing' } },
      $defs: {
        thing: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      },
    })
    expect(check({ item: { id: 'x' } })).toEqual({ valid: true })
    expect(check({ item: { id: 1 } }).valid).toBe(false)
    expect(check({ item: {} }).valid).toBe(false)
  })

  it('supports prefixItems tuple validation', () => {
    const check = validator.compile({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        pair: {
          type: 'array',
          prefixItems: [{ type: 'string' }, { type: 'number' }],
          minItems: 2,
          maxItems: 2,
        },
      },
    })
    expect(check({ pair: ['a', 1] })).toEqual({ valid: true })
    expect(check({ pair: [1, 'a'] }).valid).toBe(false)
  })
})

describe('createSchemaValidator().compile — INVALID_INPUT', () => {
  it('rejects schemas with unknown type keywords', () => {
    expect(() => validator.compile({ type: 'object', properties: { a: { type: 'mystery' } } })).toThrowError(
      RuntimeError,
    )
    try {
      validator.compile({ type: 'object', properties: { a: { type: 'mystery' } } })
    } catch (error) {
      expect(error).toBeInstanceOf(RuntimeError)
      expect((error as RuntimeError).code).toBe('INVALID_INPUT')
    }
  })

  it('rejects non-schema property values under strict mode', () => {
    expect(() => validator.compile({ type: 'object', properties: { bare: 'not-a-schema' } })).toThrowError(
      RuntimeError,
    )
  })

  it('rejects unknown keywords under strict mode', () => {
    expect(() =>
      validator.compile({ type: 'object', totallyBogusKeyword: true } as Record<string, unknown>),
    ).toThrowError(RuntimeError)
  })

  it('rejects an unsupported $schema dialect', () => {
    expect(() => validator.compile({ $schema: 'https://json-schema.org/draft/2019-09/schema' })).toThrowError(
      RuntimeError,
    )
    try {
      validator.compile({ $schema: 'https://json-schema.org/draft/2019-09/schema' })
    } catch (error) {
      expect((error as RuntimeError).code).toBe('INVALID_INPUT')
    }
  })

  it('rejects a non-string $schema', () => {
    expect(() => validator.compile({ $schema: 42 })).toThrowError(RuntimeError)
  })

  it('rejects a non-object schema root', () => {
    expect(() => validator.compile('not-a-schema' as unknown as Record<string, unknown>)).toThrow()
  })

  it('surfaces a non-Error throw while reading the schema as INVALID_INPUT', () => {
    // A hostile schema object whose property getter throws a non-Error value:
    // ajv propagates it verbatim, and compile must still normalize to
    // INVALID_INPUT rather than leaking the raw throw.
    const hostile = {
      get type(): string {
        // oxlint-disable-next-line no-throw-literal -- non-Error throws must surface too
        throw 'boom'
      },
    }
    try {
      validator.compile(hostile as unknown as Record<string, unknown>)
      expect.unreachable('compile should have thrown')
    } catch (error) {
      expect(error).toBeInstanceOf(RuntimeError)
      expect((error as RuntimeError).code).toBe('INVALID_INPUT')
      expect((error as RuntimeError).message).toContain('boom')
    }
  })
})
