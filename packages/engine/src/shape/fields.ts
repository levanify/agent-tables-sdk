/**
 * Schemas that take, refuse and print the same as the Zod types that products used before. Decode them with `reading`,
 * and print them with `inputJsonSchema`.
 */
import { Effect, Schema, SchemaGetter, SchemaTransformation } from 'effect'

/** How everything that comes in is read: all problems at once, unknown fields are refused, and texts may name the input. */
export const reading = { errors: 'all', onExcessProperty: 'error', reportInput: true } as const

/** What the printer and the texts of problems need to know beyond the schema itself. */
export interface Shape {
  /** The schema as it comes in, where the schema itself is what comes out of it. */
  readonly input: Schema.Top
  /** What the input gets when it is left out. */
  readonly fallback: { readonly value: unknown }
  /** The input side of a text says nothing, and the checks on the other side hold for it. */
  readonly sameText: true
  /** Unknown fields are left out instead of refused. */
  readonly drops: true
  /** The field that tells the members of a union apart. */
  readonly tag: string
  /** Says itself what is wrong with an input. */
  readonly tell: (input: unknown) => string
  /** The check that a number is whole. */
  readonly whole: true
  /** What a text has to be, such as "email address". */
  readonly format: { readonly name: string; readonly says: string; readonly pattern?: string }
}
const place = '~agent-kit/'
// Each part has a key of its own, because annotations replace each other by key.
const shape = (about: Partial<Shape>) =>
  Object.fromEntries(Object.entries(about).map(([part, value]) => [place + part, value]))
export const shapeIn = <Part extends keyof Shape>(
  annotations: Readonly<Record<string, unknown>> | undefined,
  part: Part,
): Shape[Part] | undefined => annotations?.[place + part] as Shape[Part] | undefined

/** A whole number that JavaScript can hold exactly. */
export const int = Schema.Number.check(
  // Limits say nothing about a number that is not whole, but both can be wrong about one that is too large.
  Schema.makeFilter<number>(Number.isInteger, { expected: 'an integer', ...shape({ whole: true }) }).abort(),
  Schema.isInt(),
)

/** Text without the white space around it. Checks after it are about what is left. */
export const trimmed: Schema.decodeTo<Schema.String, Schema.String> = Schema.String.pipe(
  Schema.decodeTo(Schema.String.annotate(shape({ sameText: true })), SchemaTransformation.trim()),
)

const formatted = (name: string, says: string, pattern: RegExp) =>
  Schema.String.check(Schema.isPattern(pattern, shape({ format: { name, says, pattern: pattern.source } })))

export const uuid = formatted(
  'uuid',
  'UUID',
  /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/,
)
/** Word for word what tools have printed so far, so the escapes stay. */
const emailText = String.raw`^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$`
export const email = formatted('email', 'email address', new RegExp(emailText))

const day =
  '(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))'
/** A day that exists, such as 2026-01-31. */
export const isoDate = formatted('date', 'ISO date', new RegExp(`^${day}$`))
/** A moment in UTC, such as 2026-01-31T09:00:00Z. */
export const isoDateTime = formatted(
  'date-time',
  'ISO datetime',
  new RegExp(`^${day}T(?:(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?(?:Z))$`),
)
/** The same moment with an offset such as +08:00 instead of Z, if somebody sends it so. */
export const isoDateTimeOffset = formatted(
  'date-time',
  'ISO datetime',
  new RegExp(`^${day}T(?:(?:[01]\\d|2[0-3]):[0-5]\\d:[0-5]\\d(?:\\.\\d+)?(?:Z|([+-](?:[01]\\d|2[0-3]):[0-5]\\d)))$`),
)

/** An address, without white space around it. `protocol` is tried on what stands before the colon, such as /^https$/. */
export const urlOf = (protocol?: RegExp, message?: string): Schema.decodeTo<Schema.String, Schema.String> => {
  const isAddress = (text: string) => {
    if (protocol?.source === /^https?$/.source && !/^https?:\/\//i.test(text)) return false
    if (!URL.canParse(text)) return false
    return protocol === undefined || new RegExp(protocol).test(new URL(text).protocol.slice(0, -1))
  }
  const address = Schema.String.pipe(
    Schema.decodeTo(
      Schema.String.annotate(shape({ sameText: true })).check(
        Schema.makeFilter<string>(isAddress, {
          expected: 'an address',
          ...(message === undefined ? {} : { message }),
          ...shape({ format: { name: 'uri', says: 'URL' } }),
        }),
      ),
      SchemaTransformation.transform({
        decode: (text) => text.trim().replace(/[\t\n\r]/g, ''),
        encode: (text) => text,
      }),
    ),
  )
  return message === undefined ? address : address.annotate(shape({ tell: () => message }))
}
export const url = urlOf()

/** Takes this value when the field is left out or undefined. */
export const withDefault =
  <S extends Schema.Top>(value: S['Type']) =>
  (schema: S) =>
    schema.pipe(
      Schema.withDecodingDefaultType<S>(Effect.succeed(value)),
      Schema.annotate(shape({ input: schema, fallback: { value } })),
    )

type Fields = Schema.Struct.Fields
/** An object whose unknown fields are left out, also where everything around it refuses them. */
export function dropping<const F extends Fields>(fields: F) {
  const inside = Schema.Struct(fields),
    known = Object.keys(fields)
  const pick = (all: object) =>
    Object.fromEntries(known.flatMap((key) => (Object.hasOwn(all, key) ? [[key, Reflect.get(all, key)]] : [])))
  return keeping(fields).pipe(
    Schema.decodeTo(Schema.toType(inside), {
      // The compiler cannot follow the fields of a struct that it does not know yet.
      decode: SchemaGetter.transform(pick) as never,
      encode: SchemaGetter.passthrough({ strict: false }) as never,
    }),
    Schema.annotate(shape({ input: inside, drops: true })),
  )
}

/** An object that keeps the fields it does not know. */
export const keeping = <const F extends Fields>(fields: F) =>
  Schema.StructWithRest(Schema.Struct(fields), [Schema.Record(Schema.String, Schema.Unknown)])
/** An object without any fields. `Schema.Struct({})` would take everything. */
export const nothing = Schema.Record(Schema.String, Schema.Never)

/** An object with names of one kind. A name that does not fit is refused, also where unknown fields are left out. */
export const record = <K extends Schema.Codec<string>, V extends Schema.Top>(names: K, values: V) =>
  Schema.Record(Schema.String, values).check(Schema.isPropertyNames(names))

/** Says in its own words what is wrong with an input that is none of its members. */
export const telling =
  (tell: (input: unknown) => string) =>
  <S extends Schema.Top>(schema: S): S['Rebuild'] =>
    schema.annotate(shape({ tell }))
/** Members that one field tells apart, so that a problem is about the member that was meant. */
export const oneOf = <const Members extends readonly Schema.Top[]>(tag: string, members: Members) =>
  Schema.Union(members).annotate(shape({ tag }))
