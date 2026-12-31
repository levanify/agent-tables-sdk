/** Everything here is tried against Zod, which said and printed all of it before. */
import { Result, Schema as S } from 'effect'
import * as fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { explain, problemText } from './explain.ts'
import * as f from './fields.ts'
import { inputJsonSchema } from './json-schema.ts'

const text = (min: number, max: number) => S.String.check(S.isMinCodePoints(min), S.isMaxCodePoints(max))
const id = /^f_[a-z]{1,5}$/
interface Tree {
  readonly name: string
  readonly inside: readonly Tree[]
}
const tree: S.Codec<Tree> = S.Struct({ name: S.String, inside: S.Array(S.suspend((): S.Codec<Tree> => tree)) })
const zTree: z.ZodType<Tree> = z.strictObject({ name: z.string(), inside: z.array(z.lazy(() => zTree)) })

const pairs: Record<string, readonly [S.Codec<unknown, unknown>, z.ZodType]> = {
  string: [S.String, z.string()],
  said: [S.String.annotate({ description: 'What it is' }), z.string().describe('What it is')],
  text: [text(1, 5), z.string().min(1).max(5)],
  'text with words': [S.String.check(S.isMinCodePoints(1, { message: 'Write it' })), z.string().min(1, 'Write it')],
  trimmed: [
    f.trimmed.check(S.isMinCodePoints(1), S.isMaxCodePoints(5)).annotate({ description: 'x' }),
    z.string().trim().min(1).max(5).describe('x'),
  ],
  pattern: [S.String.check(S.isPattern(id)), z.string().regex(id)],
  'pattern with words': [
    S.String.check(S.isPattern(id, { message: 'Name it well' })),
    z.string().regex(id, 'Name it well'),
  ],
  email: [f.email, z.email()],
  url: [f.urlOf(/^https?$/).check(S.isMaxCodePoints(30)), z.url({ protocol: /^https?$/ }).max(30)],
  https: [f.urlOf(/^https$/), z.url({ protocol: /^https$/ })],
  'any url': [f.url, z.url()],
  uuid: [f.uuid, z.uuid()],
  date: [f.isoDate, z.iso.date()],
  moment: [f.isoDateTime, z.iso.datetime()],
  offset: [f.isoDateTimeOffset, z.iso.datetime({ offset: true })],
  number: [S.Finite, z.number()],
  int: [f.int, z.int()],
  natural: [f.int.check(S.isGreaterThanOrEqualTo(0)), z.int().nonnegative()],
  between: [f.int.check(S.isGreaterThanOrEqualTo(2), S.isLessThanOrEqualTo(9)), z.int().min(2).max(9)],
  positive: [S.Finite.check(S.isGreaterThan(0), S.isLessThan(5)), z.number().positive().lt(5)],
  boolean: [S.Boolean, z.boolean()],
  literal: [S.Literal('a'), z.literal('a')],
  yes: [S.Literal(true), z.literal(true)],
  choice: [S.Literals(['a', 'b', 'c']), z.enum(['a', 'b', 'c'])],
  'choice of one': [S.Literals(['a']), z.enum(['a'])],
  json: [S.Json, z.json()],
  unknown: [S.Unknown, z.unknown()],
  nullable: [
    S.NullOr(text(1, 3)).annotate({ description: 'or null' }),
    z.string().min(1).max(3).nullable().describe('or null'),
  ],
  'nullable choice': [S.NullOr(S.Literals(['a', 'b'])), z.enum(['a', 'b']).nullable()],
  union: [
    S.Union([S.String, S.Finite, S.Boolean, S.Array(S.String)]),
    z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]),
  ],
  'union with limits': [S.Union([text(2, 3), f.int]), z.union([z.string().min(2).max(3), z.int()])],
  'union of objects': [
    S.Union([S.Struct({ a: S.String }), S.Struct({ b: S.String })]),
    z.union([z.strictObject({ a: z.string() }), z.strictObject({ b: z.string() })]),
  ],
  array: [
    S.Array(text(0, 2)).check(S.isMinLength(1), S.isMaxLength(2)),
    z.array(z.string().max(2).min(0)).min(1).max(2),
  ],
  tuple: [S.Tuple([S.String, S.Finite]), z.tuple([z.string(), z.number()])],
  record: [f.record(S.String.check(S.isPattern(id)), S.Finite), z.record(z.string().regex(id), z.number())],
  'plain record': [S.Record(S.String, S.Boolean), z.record(z.string(), z.boolean())],
  'short names': [f.record(S.String.check(S.isMaxCodePoints(3)), S.String), z.record(z.string().max(3), z.string())],
  nothing: [f.nothing, z.strictObject({})],
  keeping: [f.keeping({ edit: S.String }), z.looseObject({ edit: z.string() })],
  dropping: [
    f.dropping({ a: S.String, b: S.optional(S.Finite) }),
    z.object({ a: z.string(), b: z.number().optional() }),
  ],
  'read only': [S.Array(S.String).annotate({ readOnly: true }), z.array(z.string()).readonly()],
  tree: [tree, zTree],
  struct: [
    S.Struct({
      a: S.String,
      b: S.optional(text(1, 2)).annotate({ description: 'b' }),
      c: f.int.pipe(f.withDefault(7), S.annotate({ description: 'c' })),
      d: S.optional(S.NullOr(S.Finite)),
      e: S.Struct({ f: f.trimmed.check(S.isMinCodePoints(1)).pipe(f.withDefault('x')) }).pipe(
        f.withDefault({ f: 'y' }),
      ),
      g: S.optional(S.Union([S.String, S.Finite])),
      h: S.optional(S.Array(f.dropping({ i: S.Boolean }))),
      j: S.Array(S.String).pipe(f.withDefault([])),
    }),
    z.strictObject({
      a: z.string(),
      b: z.string().min(1).max(2).optional().describe('b'),
      c: z.int().default(7).describe('c'),
      d: z.number().nullable().optional(),
      e: z.strictObject({ f: z.string().trim().min(1).default('x') }).default({ f: 'y' }),
      g: z.union([z.string(), z.number()]).optional(),
      h: z.array(z.object({ i: z.boolean() })).optional(),
      j: z.array(z.string()).default([]),
    }),
  ],
  checked: [
    S.Struct({ a: S.optional(S.String), b: S.Array(S.String).pipe(f.withDefault([])) }).check(
      S.makeFilter(({ b }) => b.length > 0, { message: 'Needs one' }, true),
    ),
    z
      .strictObject({ a: z.string().optional(), b: z.array(z.string()).default([]) })
      .refine(({ b }) => b.length > 0, { error: 'Needs one', abort: true }),
  ],
  'kinds with several names': [
    f.oneOf('kind', [
      S.Struct({ kind: S.Literals(['a', 'b']), x: S.Finite }),
      S.Struct({ kind: S.Literal('c'), y: S.optional(text(1, 2)) }),
    ]),
    z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.enum(['a', 'b']), x: z.number() }),
      z.strictObject({ kind: z.literal('c'), y: z.string().min(1).max(2).optional() }),
    ]),
  ],
  'records in records': [
    f.record(
      S.String.check(S.isPattern(id)),
      S.Struct({ a: S.String, b: f.record(S.String.check(S.isPattern(id)), S.Finite) }),
    ),
    z.record(z.string().regex(id), z.strictObject({ a: z.string(), b: z.record(z.string().regex(id), z.number()) })),
  ],
  'url with words': [f.urlOf(/^https$/, 'Give an address'), z.url({ protocol: /^https$/, error: 'Give an address' })],
  kinds: [
    f.oneOf('kind', [
      S.Struct({ kind: S.Literal('a'), x: S.Finite }),
      S.Struct({ kind: S.Literal('b'), y: S.optional(text(1, 2)) }),
    ]),
    z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('a'), x: z.number() }),
      z.strictObject({ kind: z.literal('b'), y: z.string().min(1).max(2).optional() }),
    ]),
  ],
}

/** Changes good values in one place, so that most of a value is right. */
const pieces = [
  undefined,
  null,
  '',
  ' ',
  'a',
  ' a ',
  'ab',
  'abcdef',
  '😀😀',
  'f_a',
  0,
  1,
  -1,
  1.5,
  7,
  2 ** 60,
  -(2 ** 60),
  Number.NaN,
  Infinity,
  true,
  false,
  [],
  ['a'],
  ['a', 'b', 'c'],
  [1],
  ['a', 1],
  {},
  { a: 'x' },
  { b: 'x' },
  { kind: 'a' },
  { kind: 'a', x: 1 },
  { kind: 'b', y: 'abc' },
  { kind: 'z' },
  { kind: 'c', y: 'abc' },
  { f_a: { a: 1, b: { f_a: 'x', g: 1 } } },
  { f_a: { a: 'x', b: { f_a: 1 } } },
  { f_a: 1 },
  { f_a: 'x', g: 1 },
  { edit: 'x', more: [1] },
  'a@b.co',
  ' https://x.co/a ',
  'http:x.co',
  'ftp://x.co',
  '2026-02-30',
  '2026-01-31',
  '2026-01-31T09:00:00Z',
  '2026-01-31T09:00:00+08:00',
  '2026-01-31T09:00Z',
  '123e4567-e89b-42d3-a456-426614174000',
  { name: 'n', inside: [] },
  { name: 'n', inside: [{ name: 1, inside: [], z: 1 }] },
  { a: 1, b: 2, c: 3 },
  { abcd: 'x' },
]
const piece = fc.constantFrom(...pieces)
const keys = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'zz', 'y y']
const thing = fc.oneof(
  { weight: 3, arbitrary: piece },
  fc.array(piece, { maxLength: 4 }),
  fc.dictionary(fc.constantFrom(...keys, 'kind', 'x', 'y', 'f_a', 'edit'), piece, { maxKeys: 5 }),
  fc.record(
    {
      a: fc.oneof(fc.string(), piece),
      b: piece,
      c: piece,
      d: piece,
      e: fc.oneof(piece, fc.record({ f: piece, z: piece }, { requiredKeys: [] })),
      g: piece,
      h: fc.oneof(piece, fc.array(fc.record({ i: piece, z: piece }, { requiredKeys: [] }), { maxLength: 3 })),
      j: fc.array(fc.oneof(fc.string(), piece), { maxLength: 3 }),
    },
    { requiredKeys: [] },
  ),
  fc.jsonValue(),
)
/** Zod left a field named `__proto__` out without a word. Now it is a name like any other, and one that no ID allows.
 * It also measured every object with a field named `length`, and said "expected unknown to be >=1" about it. */
const isOdd = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  (Object.hasOwn(value, '__proto__') ||
    (!Array.isArray(value) && 'length' in value) ||
    Object.values(value).some(isOdd))
const plain = (value: unknown) =>
  value === undefined
    ? undefined
    : JSON.parse(JSON.stringify(value, (_, one) => (one === undefined ? '~undefined' : one)))

describe.each(Object.entries(pairs))('%s', (_, [mine, old]) => {
  test('prints the same', () => {
    const { $schema: _, ...printed } = z.toJSONSchema(old, { io: 'input', unrepresentable: 'any' }) as Record<
      string,
      unknown
    >
    expect(inputJsonSchema(mine)).toEqual(printed)
  })
  test('takes, fills in and refuses the same, in the same words', () => {
    const read = S.decodeUnknownResult(mine as S.Codec<unknown>, f.reading)
    return fc.assert(
      fc.property(
        thing.filter((value) => !isOdd(value)),
        (value) => {
          const was = old.safeParse(value),
            is = read(value)
          if (was.success)
            expect(Result.isSuccess(is) ? plain(is.success) : problemText(explain(is.failure))).toEqual(plain(was.data))
          else expect(Result.isFailure(is) ? problemText(explain(is.failure)) : is).toBe(z.prettifyError(was.error))
        },
      ),
      { numRuns: Number(process.env.FAST_CHECK_RUNS ?? 400) },
    )
  })
})
