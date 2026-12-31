/** Prints a schema as JSON Schema, in the same words as `z.toJSONSchema`, so that released tools stay as they are. */
import { Schema, SchemaAST } from 'effect'
import { shapeIn } from './fields.ts'

type Json = Record<string, unknown>
export interface Printing {
  /** What comes in, or what comes out of it. */
  readonly side?: 'input' | 'output'
  /** "ref" writes what stands in several places once, under `$defs`. */
  readonly reused?: 'inline' | 'ref'
  /** What happens to fields that an object does not know. The same as the option for decoding. */
  readonly onExcessProperty?: 'error' | 'ignore'
}
type Notes = Readonly<Record<string, unknown>>
type Checks = readonly SchemaAST.Check<never>[]

/** Everything that was said about a schema. What was said after a check stands with that check. */
export const notesOf = (ast: SchemaAST.AST): Notes => {
  const all: Record<string, unknown> = { ...ast.annotations }
  for (const { annotations } of checksOf(ast)) Object.assign(all, said(annotations))
  return Object.assign(all, said(ast.context?.annotations))
}
/** Without what a check says only about itself. */
const said = (annotations: Notes | undefined): Notes =>
  Object.fromEntries(
    Object.entries(annotations ?? {}).filter(
      ([key]) => !['expected', 'message', 'toJsonSchema', 'representation', 'arbitraryConstraint'].includes(key),
    ),
  )
export const checksOf = (ast: SchemaAST.AST): Checks =>
  ((ast.checks ?? []) as Checks).flatMap((check) => (check._tag === 'FilterGroup' ? flat(check) : [check]))
const flat = (group: SchemaAST.FilterGroup<never>): Checks =>
  (group.checks as Checks).flatMap((check) => (check._tag === 'FilterGroup' ? flat(check) : [check]))

const isLiterals = (ast: SchemaAST.AST): ast is SchemaAST.Union<SchemaAST.Literal> =>
  SchemaAST.isUnion(ast) && ast.types.length > 0 && ast.types.every(SchemaAST.isLiteral)
const isNothing = ({ type }: SchemaAST.IndexSignature) => SchemaAST.isNever(type)

class Printer {
  readonly #side: 'input' | 'output'
  readonly #isStrict: boolean
  readonly #names = new Map<SchemaAST.AST, string>()
  readonly defs: Json = {}
  #count = 0
  constructor({ side = 'input', onExcessProperty = 'error' }: Printing) {
    this.#side = side
    this.#isStrict = onExcessProperty === 'error'
  }

  /** The whole. What stands inside of itself refers to it by "#". */
  start(ast: SchemaAST.AST): Json {
    this.#names.set(ast, '#')
    return isJson(ast) ? { ...this.#json(ast), ...metaOf(notesOf(ast)) } : this.print(ast)
  }
  print(ast: SchemaAST.AST, drops = false): Json {
    const notes = notesOf(ast),
      id = notes.identifier
    if (typeof id !== 'string') return this.#whole(ast, notes, drops)
    if (this.defs[id] === undefined) {
      this.defs[id] = {}
      this.defs[id] = { id, ...this.#whole(ast, notes, drops) }
    }
    return { $ref: `#/$defs/${id}` }
  }
  #whole(ast: SchemaAST.AST, notes: Notes, drops: boolean): Json {
    const input = shapeIn(notes, 'input'),
      fallback = shapeIn(notes, 'fallback')
    if (input === undefined || this.#side === 'output') return { ...this.#bare(ast, drops), ...metaOf(notes) }
    const inside = this.print(input.ast, drops || shapeIn(notes, 'drops') === true)
    return {
      ...inside,
      ...metaOf(notes),
      ...(fallback === undefined ? {} : { default: structuredClone(fallback.value) }),
    }
  }
  #bare(ast: SchemaAST.AST, drops: boolean): Json {
    const encoding = this.#side === 'input' ? ast.encoding : undefined
    if (encoding !== undefined && shapeIn(notesOf(ast), 'sameText') !== true) {
      const link = encoding.at(-1)
      if (link !== undefined) return this.print(link.to, drops)
    }
    const json = this.#kind(ast, drops)
    return Object.assign(
      json,
      limitsOf(checksOf(ast), json.type, (names) => this.print(names)),
    )
  }
  #kind(ast: SchemaAST.AST, drops: boolean): Json {
    if (isJson(ast)) return this.#cycle(ast, () => this.#json(ast))
    switch (ast._tag) {
      case 'String':
      case 'TemplateLiteral':
        return { type: 'string' }
      case 'Number':
        return { type: 'number' }
      case 'Boolean':
        return { type: 'boolean' }
      case 'Null':
        return { type: 'null' }
      case 'Never':
        return { not: {} }
      case 'Literal':
        return { type: typeof ast.literal, const: ast.literal }
      case 'Enum':
        return enumOf(ast.enums.map(([, value]) => value))
      case 'Arrays':
        return this.#list(ast)
      case 'Objects':
        return this.#object(ast, drops)
      case 'Union':
        return this.#union(ast)
      case 'Suspend':
        return this.#cycle(ast.thunk(), (inside) => this.print(inside))
      default:
        return {}
    }
  }
  /** Something that can stand inside of itself. Each has one name, in the order in which they come. */
  #cycle(ast: SchemaAST.AST, print: (ast: SchemaAST.AST) => Json): Json {
    let name = this.#names.get(ast)
    if (name === undefined) {
      name = `__schema${this.#count++}`
      this.#names.set(ast, name)
      this.defs[name] = print(ast)
    }
    return { $ref: refTo(name) }
  }
  #json(ast: SchemaAST.AST): Json {
    const $ref = refTo(this.#names.get(ast) ?? '#')
    return {
      anyOf: [
        { type: 'string' },
        { type: 'number' },
        { type: 'boolean' },
        { type: 'null' },
        { type: 'array', items: { $ref } },
        { type: 'object', propertyNames: { type: 'string' }, additionalProperties: { $ref } },
      ],
    }
  }
  #list({ elements, rest }: SchemaAST.Arrays): Json {
    const [items] = rest
    if (elements.length === 0) return { type: 'array', items: items === undefined ? false : this.print(items) }
    const least = elements.findLastIndex((one) => !this.#isOptional(one)) + 1
    return {
      type: 'array',
      prefixItems: elements.map((one) => this.print(one)),
      items: items === undefined ? false : this.print(items),
      ...(least > 0 ? { minItems: least } : {}),
      ...(items === undefined ? { maxItems: elements.length } : {}),
    }
  }
  #object({ propertySignatures, indexSignatures }: SchemaAST.Objects, drops: boolean): Json {
    const [names] = indexSignatures
    if (names !== undefined && propertySignatures.length === 0 && !isNothing(names))
      return {
        type: 'object',
        propertyNames: this.print(names.parameter),
        additionalProperties: this.print(names.type),
      }
    const required = propertySignatures.filter(({ type }) => !this.#isOptional(type)).map(({ name }) => String(name))
    const isClosed = this.#side === 'output' || (this.#isStrict && !drops)
    return {
      type: 'object',
      properties: Object.fromEntries(propertySignatures.map(({ name, type }) => [String(name), this.#field(type)])),
      ...(required.length > 0 ? { required } : {}),
      ...(names !== undefined && !isNothing(names)
        ? { additionalProperties: this.print(names.type) }
        : isClosed
          ? { additionalProperties: false }
          : {}),
    }
  }
  /** A field that can be left out may also be undefined, which JSON does not know. */
  #field(ast: SchemaAST.AST): Json {
    if (!SchemaAST.isUnion(ast) || !ast.types.some(SchemaAST.isUndefined)) return this.print(ast)
    const [only, ...others] = ast.types.filter((type) => !SchemaAST.isUndefined(type))
    const json = only === undefined ? {} : others.length === 0 ? this.print(only) : this.#anyOf([only, ...others])
    return { ...json, ...metaOf(notesOf(ast)) }
  }
  #isOptional(ast: SchemaAST.AST): boolean {
    if (this.#side === 'output') return SchemaAST.isOptional(ast)
    const notes = notesOf(ast)
    if (shapeIn(notes, 'fallback') !== undefined) return true
    const input = shapeIn(notes, 'input')
    if (input !== undefined) return SchemaAST.isOptional(ast) || this.#isOptional(input.ast)
    return SchemaAST.isOptional(SchemaAST.toEncoded(ast))
  }
  #union(ast: SchemaAST.Union): Json {
    if (isLiterals(ast)) return enumOf(ast.types.map(({ literal }) => literal))
    if (shapeIn(notesOf(ast), 'tag') !== undefined) return { oneOf: ast.types.map((type) => this.print(type)) }
    return this.#anyOf(ast.types)
  }
  #anyOf(types: readonly SchemaAST.AST[]): Json {
    return compact(types.map((type) => this.print(type)))
  }
}

const refTo = (name: string) => (name === '#' ? name : `#/$defs/${name}`)
/** Kinds without any limits come as one list of types. */
function compact(anyOf: readonly Json[]): Json {
  const isBare = anyOf.every((one) => Object.keys(one).length === 1 && one.type !== undefined)
  if (!isBare) return { anyOf }
  const types = [...new Set(anyOf.flatMap(({ type }) => type))]
  return { type: types.length === 1 ? types[0] : types }
}
function enumOf(values: readonly unknown[]): Json {
  const kinds = new Set(values.map((value) => typeof value)),
    [kind] = kinds
  return { ...(kinds.size === 1 ? { type: kind } : {}), enum: values }
}
const json = Schema.Json.ast
const isJson = (ast: SchemaAST.AST) =>
  SchemaAST.isDeclaration(ast) && SchemaAST.isDeclaration(json) && ast.run === json.run
function metaOf(notes: Notes): Json {
  const told = ['title', 'description', 'examples', 'default', 'deprecated', 'readOnly'] as const
  return Object.fromEntries(told.flatMap((key) => (notes[key] === undefined ? [] : [[key, notes[key]]])))
}

const least = (now: unknown, next: number) => (typeof now === 'number' ? Math.max(now, next) : next)
const most = (now: unknown, next: number) => (typeof now === 'number' ? Math.min(now, next) : next)
/** What the checks add. Of two limits the tighter one counts. */
function limitsOf(checks: Checks, type: unknown, names: (ast: SchemaAST.AST) => Json): Json {
  const json: Json = {},
    patterns: string[] = []
  const low = (key: string, value: unknown) => {
    if (typeof value === 'number') json[key] = least(json[key], value)
  }
  const high = (key: string, value: unknown) => {
    if (typeof value === 'number') json[key] = most(json[key], value)
  }
  const isList = type === 'array'
  for (const { annotations } of checks) {
    const id = String(annotations?.representation?.id).replace('effect/schema/', ''),
      payload = (annotations?.representation?.payload ?? {}) as Json,
      format = shapeIn(annotations, 'format')
    if (format !== undefined) {
      json.format = format.name
      if (format.pattern !== undefined) patterns.push(format.pattern)
      continue
    }
    switch (id) {
      case 'isInt':
        json.type = 'integer'
        low('minimum', Number.MIN_SAFE_INTEGER)
        high('maximum', Number.MAX_SAFE_INTEGER)
        break
      case 'isGreaterThanOrEqualTo':
        low('minimum', payload.minimum)
        break
      case 'isLessThanOrEqualTo':
        high('maximum', payload.maximum)
        break
      case 'isBetween':
        low(payload.exclusiveMinimum === true ? 'exclusiveMinimum' : 'minimum', payload.minimum)
        high(payload.exclusiveMaximum === true ? 'exclusiveMaximum' : 'maximum', payload.maximum)
        break
      case 'isGreaterThan':
        low('exclusiveMinimum', payload.exclusiveMinimum)
        break
      case 'isLessThan':
        high('exclusiveMaximum', payload.exclusiveMaximum)
        break
      case 'isMultipleOf':
        json.multipleOf = payload.divisor
        break
      case 'isMinLength':
      case 'isMinCodePoints':
        low(isList ? 'minItems' : 'minLength', payload.minLength ?? payload.minCodePoints)
        break
      case 'isMaxLength':
      case 'isMaxCodePoints':
        high(isList ? 'maxItems' : 'maxLength', payload.maxLength ?? payload.maxCodePoints)
        break
      case 'isBetweenLength':
      case 'isBetweenCodePoints':
        low(isList ? 'minItems' : 'minLength', payload.minimum)
        high(isList ? 'maxItems' : 'maxLength', payload.maximum)
        break
      case 'isPattern':
        patterns.push(String(payload.source))
        break
      case 'isPropertyNames': {
        const [keys] = annotations?.representation?.schemas ?? []
        if (keys !== undefined) json.propertyNames = names(keys)
        break
      }
    }
  }
  if (patterns.length === 1) json.pattern = patterns[0]
  if (patterns.length > 1) json.allOf = patterns.map((pattern) => ({ pattern }))
  if (typeof json.exclusiveMinimum === 'number' && json.exclusiveMinimum >= Number(json.minimum ?? -Infinity))
    delete json.minimum
  else delete json.exclusiveMinimum
  if (typeof json.exclusiveMaximum === 'number' && json.exclusiveMaximum <= Number(json.maximum ?? Infinity))
    delete json.maximum
  else delete json.exclusiveMaximum
  return json
}

/** Writes what stands in several places once, where that makes the whole shorter. */
function shared(json: Json): Json {
  const seen = new Map<string, number>()
  const count = (value: unknown, isNames: boolean): void => {
    if (typeof value !== 'object' || value === null) return
    if (Array.isArray(value)) {
      for (const one of value) count(one, false)
      return
    }
    if (!isNames) {
      const text = JSON.stringify(value),
        times = (seen.get(text) ?? 0) + 1
      seen.set(text, times)
      if (times > 1) return
    }
    for (const [key, one] of Object.entries(value)) count(one, !isNames && isNamed(key))
  }
  count(json, false)
  const defs: Json = {},
    names = new Map<string, string>()
  const turn = (value: unknown, isNames: boolean, isTop = false): unknown => {
    if (typeof value !== 'object' || value === null) return value
    if (Array.isArray(value)) return value.map((one) => turn(one, false))
    const inside = () =>
      Object.fromEntries(Object.entries(value).map(([key, one]) => [key, turn(one, !isNames && isNamed(key))]))
    const text = JSON.stringify(value)
    if (isNames || isTop || text.length < shortest || (seen.get(text) ?? 0) < 2) return inside()
    let name = names.get(text)
    if (name === undefined) {
      name = `shared${names.size}`
      names.set(text, name)
      defs[name] = inside()
    }
    return { $ref: `#/$defs/${name}` }
  }
  const { $defs, ...rest } = turn(json, false, true) as Json
  const all = { ...($defs as Json | undefined), ...defs }
  return Object.keys(all).length === 0 ? rest : { ...rest, $defs: all }
}
const shortest = 80
const isNamed = (key: string) => key === 'properties' || key === '$defs'

/** What a schema takes, or with `side: "output"` what comes out of it, as JSON Schema of the draft 2020-12. */
export function inputJsonSchema(schema: Schema.Top, options: Printing = {}): Json {
  const printer = new Printer(options),
    json = printer.start(schema.ast),
    all = Object.keys(printer.defs).length === 0 ? json : { ...json, $defs: printer.defs }
  return options.reused === 'ref' ? shared(all) : all
}
