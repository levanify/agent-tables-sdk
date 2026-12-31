/** Says what is wrong with some input, in the words that agents and people know from before. */
import { Result, Schema, SchemaAST, SchemaIssue } from 'effect'
import { reading, shapeIn } from './fields.ts'
import { checksOf, notesOf } from './json-schema.ts'

export interface Problem {
  readonly path: readonly PropertyKey[]
  readonly message: string
}
interface Found extends Problem {
  /** The input is of the right kind, and only one of its limits does not hold. */
  readonly isLimit: boolean
}
type Issue = SchemaIssue.Issue

const badName = 'Invalid key in record'
const quoted = (value: unknown) => (typeof value === 'string' ? `"${value}"` : String(value))
function kindOf(value: unknown): string {
  if (typeof value === 'number') return Number.isFinite(value) ? 'number' : String(value)
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value !== 'object') return typeof value
  const maker = Object.getPrototypeOf(value)
  return maker === null || maker === Object.prototype ? 'object' : (value.constructor?.name ?? 'object')
}
const inputOf = (issue: Issue): unknown => ('input' in issue ? issue.input : undefined)
const messageOf = (ast: SchemaAST.AST): string | undefined => {
  const said = [...(ast.checks ?? []).map(({ annotations }) => annotations), ast.annotations]
  const own = ast.checks === undefined ? said.at(-1)?.message : undefined
  return typeof own === 'string' ? own : undefined
}

/** What the input should have been, for an input of another kind. */
function mismatch(ast: SchemaAST.AST, input: unknown): string {
  const own = shapeIn(notesOf(ast), 'tell')?.(input) ?? messageOf(ast)
  if (own !== undefined) return own
  const expected = (kind: string) => `Invalid input: expected ${kind}, received ${kindOf(input)}`
  const notes = notesOf(ast),
    before = shapeIn(notes, 'input')
  if (before !== undefined) return mismatch(before.ast, input)
  if (ast.encoding !== undefined && shapeIn(notes, 'sameText') !== true) {
    const link = ast.encoding.at(-1)
    if (link !== undefined) return mismatch(link.to, input)
  }
  switch (ast._tag) {
    case 'String':
      return expected('string')
    case 'Number':
      return expected('number')
    case 'Boolean':
      return expected('boolean')
    case 'Null':
      return expected('null')
    case 'Undefined':
      return expected('undefined')
    case 'Never':
      return expected('never')
    case 'Arrays':
      return expected(ast.elements.length > 0 ? 'tuple' : 'array')
    case 'Objects':
      return expected(isRecord(ast) ? 'record' : 'object')
    case 'Literal':
      return `Invalid input: expected ${quoted(ast.literal)}`
    case 'Enum':
      return oneOf(ast.enums.map(([, value]) => value))
    case 'Suspend':
      return mismatch(ast.thunk(), input)
    case 'Union': {
      const inside = present(ast)
      if (inside.length === 1 && inside[0] !== undefined) return mismatch(inside[0], input)
      if (inside.every(SchemaAST.isLiteral)) return oneOf(inside.map(({ literal }) => literal))
      return shapeIn(notes, 'tag') === undefined ? 'Invalid input' : expected('object')
    }
    default:
      return 'Invalid input'
  }
}
const oneOf = (values: readonly unknown[]) =>
  values.length === 1
    ? `Invalid input: expected ${quoted(values[0])}`
    : `Invalid option: expected one of ${values.map(quoted).join('|')}`
const isRecord = ({ propertySignatures, indexSignatures }: SchemaAST.Objects) =>
  propertySignatures.length === 0 && indexSignatures.length > 0 && !isNothing(indexSignatures)
const isNothing = ([only]: readonly SchemaAST.IndexSignature[]) => only !== undefined && SchemaAST.isNever(only.type)
/** The members that say what is wanted. That a field may be blank or missing goes without saying. */
const present = ({ types }: SchemaAST.Union) => {
  const rest = types.filter((type) => !SchemaAST.isNull(type) && !SchemaAST.isUndefined(type))
  return rest.length === 0 ? types : rest
}

const sized = (many: boolean, least: boolean, count: unknown, isExact = false) =>
  `Too ${least ? 'small' : 'big'}: expected ${many ? 'array' : 'string'} to have ${isExact ? 'exactly ' : least ? '>=' : '<='}${count} ${many ? 'items' : 'characters'}`
const limited = (least: boolean, sign: string, limit: unknown, kind = 'number') =>
  `Too ${least ? 'small' : 'big'}: expected ${kind} to be ${sign}${limit}`
/** The limit that does not hold. A check with a message of its own says that. */
function limit({ filter, issue }: SchemaIssue.Filter, input: unknown): { message: string; isLimit: boolean } {
  const { annotations } = filter,
    id = String(annotations?.representation?.id).replace('effect/schema/', ''),
    payload = (annotations?.representation?.payload ?? {}) as Readonly<Record<string, unknown>>,
    format = shapeIn(annotations, 'format'),
    many = Array.isArray(input),
    size = many ? (input as readonly unknown[]).length : lengthOf(String(input))
  const say = (message: string) => ({ message: annotations?.message ?? message, isLimit: !filter.aborted })
  if (format !== undefined) return say(`Invalid ${format.says}`)
  if (shapeIn(annotations, 'whole') === true)
    return {
      message:
        annotations?.message ??
        `Invalid input: expected ${Number.isFinite(input) ? 'int' : 'number'}, received ${kindOf(input)}`,
      isLimit: false,
    }
  switch (id) {
    case 'isInt':
      return say(
        Number(input) > 0
          ? limited(false, '<=', Number.MAX_SAFE_INTEGER, 'int')
          : limited(true, '>=', Number.MIN_SAFE_INTEGER, 'int'),
      )
    case 'isFinite':
      return {
        message: annotations?.message ?? `Invalid input: expected number, received ${kindOf(input)}`,
        isLimit: false,
      }
    case 'isGreaterThanOrEqualTo':
      return say(limited(true, '>=', payload.minimum))
    case 'isLessThanOrEqualTo':
      return say(limited(false, '<=', payload.maximum))
    case 'isGreaterThan':
      return say(limited(true, '>', payload.exclusiveMinimum))
    case 'isLessThan':
      return say(limited(false, '<', payload.exclusiveMaximum))
    case 'isBetween':
      return Number(input) < Number(payload.minimum) || (payload.exclusiveMinimum === true && input === payload.minimum)
        ? say(limited(true, payload.exclusiveMinimum === true ? '>' : '>=', payload.minimum))
        : say(limited(false, payload.exclusiveMaximum === true ? '<' : '<=', payload.maximum))
    case 'isMultipleOf':
      return say(`Invalid number: must be a multiple of ${payload.divisor}`)
    case 'isMinLength':
    case 'isMinCodePoints':
      return say(sized(many, true, payload.minLength ?? payload.minCodePoints))
    case 'isMaxLength':
    case 'isMaxCodePoints':
      return say(sized(many, false, payload.maxLength ?? payload.maxCodePoints))
    case 'isBetweenLength':
    case 'isBetweenCodePoints': {
      const isLess = size < Number(payload.minimum)
      return say(sized(many, isLess, isLess ? payload.minimum : payload.maximum, payload.minimum === payload.maximum))
    }
    case 'isPattern':
      return say(`Invalid string: must match pattern /${payload.source}/${payload.flags ?? ''}`)
    default: {
      const said = 'annotations' in issue ? issue.annotations?.message : undefined
      return say(typeof said === 'string' ? said : 'Invalid input')
    }
  }
}

function found(issue: Issue, path: readonly PropertyKey[], ast?: SchemaAST.AST): readonly Found[] {
  const one = (message: string, isLimit = false): readonly Found[] => [{ path, message, isLimit }]
  switch (issue._tag) {
    case 'Pointer':
      return found(issue.issue, [...path, ...issue.path], ast)
    case 'Encoding':
      return issue.issue._tag === 'InvalidType'
        ? wrong(issue.ast, inputOf(issue.issue), path)
        : found(issue.issue, path, issue.ast)
    case 'Filter': {
      if (issue.filter.annotations?.representation?.id === 'effect/schema/isPropertyNames')
        return names(issue.issue, path)
      if (issue.issue._tag === 'Pointer' || issue.issue._tag === 'Composite') return limits(issue.issue, path)
      const { message, isLimit } = limit(issue, inputOf(issue))
      return one(message, isLimit)
    }
    case 'Composite':
      return composite(issue, path)
    case 'AnyOf':
      return union(issue, path)
    case 'InvalidType':
      return wrong(issue.ast, inputOf(issue), path)
    case 'MissingKey':
      return ast === undefined ? one('Invalid input') : wrong(ast, undefined, path)
    case 'UnexpectedKey':
      return one(badName)
    case 'OneOf':
      return one('Invalid input: more than one option matched')
    default:
      return one(issue.annotations?.message ?? 'Invalid input', true)
  }
}
/** An input of another kind. Texts and lists both have a length, so one instead of the other is also told about that. */
function wrong(ast: SchemaAST.AST, input: unknown, path: readonly PropertyKey[]): readonly Found[] {
  const measured = measuredIn(ast),
    first = { path, message: mismatch(ast, input), isLimit: false },
    many = Array.isArray(input)
  if (measured === undefined || (!many && typeof input !== 'string')) return [first]
  const size = many ? input.length : lengthOf(input)
  const sizes = checksOf(measured).flatMap(({ annotations }) => {
    const { least, most } = sizeIn(annotations)
    if (size >= least && size <= most) return []
    const isLess = size < least
    return [{ path, message: annotations?.message ?? sized(many, isLess, isLess ? least : most), isLimit: true }]
  })
  return [first, ...sizes]
}
const lengthOf = (text: string) => [...text].length
type Checked = SchemaAST.Check<never>['annotations']
/** The lengths that a check allows. */
function sizeIn(annotations: Checked): { readonly least: number; readonly most: number } {
  const all = (annotations?.representation?.payload ?? {}) as Readonly<Record<string, unknown>>
  const isBetween = /isBetween(Length|CodePoints)$/.test(String(annotations?.representation?.id))
  const least = all.minLength ?? all.minCodePoints ?? (isBetween ? all.minimum : undefined),
    most = all.maxLength ?? all.maxCodePoints ?? (isBetween ? all.maximum : undefined)
  return {
    least: typeof least === 'number' ? least : 0,
    most: typeof most === 'number' ? most : Number.POSITIVE_INFINITY,
  }
}
/** The text or list that a schema asks for, also behind "or blank" and a default. */
function measuredIn(ast: SchemaAST.AST): SchemaAST.AST | undefined {
  const before = shapeIn(notesOf(ast), 'input')
  if (before !== undefined) return measuredIn(before.ast)
  if (SchemaAST.isString(ast) || SchemaAST.isArrays(ast)) return ast
  if (!SchemaAST.isUnion(ast)) return undefined
  const [only, ...others] = present(ast)
  return only === undefined || others.length > 0 ? undefined : measuredIn(only)
}
/** What a check of our own found at places inside. */
const limits = (issue: Issue, path: readonly PropertyKey[]) =>
  found(issue, path).map((problem) => ({ ...problem, isLimit: true }))
const names = (issue: Issue, path: readonly PropertyKey[]): readonly Found[] =>
  (issue._tag === 'Composite' ? issue.issues : [issue]).map((one) => ({
    path: [...path, ...(one._tag === 'Pointer' ? one.path : [])],
    message: badName,
    isLimit: false,
  }))

/** Limits of the whole list or object. Effect stops before them when something inside is wrong. */
function outerLimits(ast: SchemaAST.AST, input: unknown): readonly Issue[] {
  const filters = checksOf(ast) as readonly SchemaAST.Filter<unknown>[]
  return filters.flatMap((filter) => {
    if (!/is(Min|Max|Between)Length$|isPropertyNames$/.test(String(filter.annotations?.representation?.id))) return []
    const issue = filter.run(input, ast, reading)
    return issue === undefined ? [] : [new SchemaIssue.Filter(filter, issue, input, reading)]
  })
}
const isTooLong = (issue: Issue, input: unknown) =>
  issue._tag === 'Filter' && Array.isArray(input) && input.length > sizeIn(issue.filter.annotations).most
const isAboutFinite = ({ annotations }: SchemaAST.Filter<never>) =>
  annotations?.representation?.id === 'effect/schema/isFinite'

function composite(issue: SchemaIssue.Composite, path: readonly PropertyKey[]): readonly Found[] {
  const { ast } = issue,
    input = inputOf(issue),
    hasLimits = issue.issues.some(({ _tag }) => _tag === 'Filter'),
    issues = hasLimits ? issue.issues : [...issue.issues, ...outerLimits(ast, input)]
  if (SchemaAST.isArrays(ast) && Array.isArray(input)) {
    const { length } = input,
      count = ast.elements.length,
      size = (least: boolean) => [{ path, message: sized(true, least, count), isLimit: false }]
    // Nobody looks at what is in a list that is too long or too short.
    const long = issues.find((one) => isTooLong(one, input))
    if (long !== undefined) return found(long, path).map((problem) => ({ ...problem, isLimit: false }))
    if (count > 0 && ast.rest.length === 0 && length < count) return size(true)
    const isLonger = count > 0 && ast.rest.length === 0 && length > count
    const known = issues.filter((one) => one._tag !== 'Pointer' || Number(one.path[0]) < count || !isLonger)
    return [...(isLonger ? size(false) : []), ...known.flatMap((one) => found(one, path, inside(ast, one)))]
  }
  if (SchemaAST.isObjects(ast)) return ofObject(ast, issues, input, path)
  const notFinite = issues.find((one) => one._tag === 'Filter' && isAboutFinite(one.filter))
  return (notFinite === undefined ? issues : [notFinite]).flatMap((one) => found(one, path, inside(ast, one)))
}
function ofObject(
  ast: SchemaAST.Objects,
  issues: readonly Issue[],
  input: unknown,
  path: readonly PropertyKey[],
): readonly Found[] {
  const all = issues.flatMap((issue) => found(issue, path, inside(ast, issue)))
  if (isRecord(ast)) {
    // What stands under a name that does not fit does not matter. Everything else comes in the order of the input.
    const order = typeof input === 'object' && input !== null ? Object.keys(input) : [],
      nameOf = (problem: Found) => String(problem.path[path.length] ?? ''),
      isMisnamed = (problem: Found) => problem.message === badName && problem.path.length === path.length + 1,
      misnamed = new Set(all.filter(isMisnamed).map(nameOf))
    return all
      .filter((problem) => isMisnamed(problem) || !misnamed.has(nameOf(problem)))
      .toSorted((a, b) => order.indexOf(nameOf(a)) - order.indexOf(nameOf(b)))
  }
  const isUnknown = (issue: Issue) =>
    issue._tag === 'Pointer' && (issue.issue._tag === 'UnexpectedKey' || isNothing(ast.indexSignatures))
  const unknown = issues.flatMap((issue) => (issue._tag === 'Pointer' && isUnknown(issue) ? [issue.path[0]] : []))
  if (unknown.length === 0) return all
  const message = `Unrecognized key${unknown.length > 1 ? 's' : ''}: ${unknown.map(quoted).join(', ')}`
  const known = issues.filter((issue) => !isUnknown(issue)).flatMap((issue) => found(issue, path, inside(ast, issue)))
  const unread = { path, message, isLimit: true }
  return known.length > 0 ? [...known, unread] : [unread, ...ownChecks(ast, input, path)]
}
/** Checks of an object that Effect did not come to, because the object has fields that are not known. */
function ownChecks(ast: SchemaAST.Objects, input: unknown, path: readonly PropertyKey[]): readonly Found[] {
  if (ast.checks === undefined) return []
  const read = Schema.decodeUnknownResult(Schema.make<Schema.Codec<unknown>>(ast), {
    ...reading,
    onExcessProperty: 'ignore',
  })(input)
  return Result.isSuccess(read) ? [] : found(read.failure.issue, path)
}
/** The schema of the place that a problem is about. */
function inside(ast: SchemaAST.AST, issue: Issue): SchemaAST.AST | undefined {
  if (issue._tag !== 'Pointer') return ast
  const [key] = issue.path
  if (SchemaAST.isObjects(ast))
    return ast.propertySignatures.find(({ name }) => name === key)?.type ?? ast.indexSignatures[0]?.type
  return SchemaAST.isArrays(ast) ? (ast.elements[Number(key)] ?? ast.rest[0]) : ast
}

function union(issue: SchemaIssue.AnyOf, path: readonly PropertyKey[]): readonly Found[] {
  const { ast, issues } = issue,
    input = inputOf(issue),
    one = (message: string, at = path): readonly Found[] => [{ path: at, message, isLimit: false }],
    wanted = present(ast),
    own = shapeIn(notesOf(ast), 'tell')?.(input) ?? messageOf(ast),
    tag = shapeIn(notesOf(ast), 'tag')
  if (wanted.length === 1 && wanted[0] !== undefined)
    return issues.length === 0
      ? wrong(wanted[0], input, path)
      : issues.flatMap((inner) => found(inner, path, wanted[0]))
  if (wanted.every(SchemaAST.isLiteral)) return one(own ?? oneOf(wanted.map(({ literal }) => literal)))
  if (tag !== undefined) {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) return one(mismatch(ast, input))
    const tags = wanted.map((type) => tagsOf(type, tag)),
      given = Reflect.get(input, tag),
      // Effect tries every member whose tag can be several things, besides the one that was meant.
      tried = tags.filter((all) => all.length > 1 || all.includes(given))
    if (!tags.some((all) => all.includes(given)))
      return one(
        own ??
          `Invalid discriminator value. Expected ${tags
            .flat()
            .map((value) => `'${value}'`)
            .join(' | ')}`,
        [...path, tag],
      )
    return issues.flatMap((inner, index) => (tried[index]?.includes(given) === true ? found(inner, path) : []))
  }
  const each = issues.map((inner) => found(inner, path)),
    near = each.filter((problems) => problems.every(({ isLimit }) => isLimit)),
    [only] = near
  return near.length === 1 && only !== undefined ? only : one(own ?? 'Invalid input')
}
/** What the field that tells a member apart can be. */
function tagsOf(ast: SchemaAST.AST, tag: string): readonly unknown[] {
  const encoded = SchemaAST.toEncoded(ast)
  if (SchemaAST.isUnion(encoded)) return encoded.types.flatMap((type) => tagsOf(type, tag))
  if (!SchemaAST.isObjects(encoded)) return []
  const type = encoded.propertySignatures.find(({ name }) => name === tag)?.type
  if (type === undefined) return []
  if (SchemaAST.isLiteral(type)) return [type.literal]
  return SchemaAST.isUnion(type) ? type.types.flatMap((one) => (SchemaAST.isLiteral(one) ? [one.literal] : [])) : []
}

/** Everything that is wrong. Decode with `reading`, so that all problems are there and say what they got. */
export const explain = (error: Schema.SchemaError | Issue): readonly Problem[] =>
  found(Schema.isSchemaError(error) ? error.issue : error, []).map(({ path, message }) => ({ path, message }))

/** The problems as one text, those about the whole first. */
export const problemText = (problems: readonly Problem[]): string =>
  problems
    .toSorted((a, b) => a.path.length - b.path.length)
    .map(({ path, message }) => (path.length === 0 ? `✖ ${message}` : `✖ ${message}\n  → at ${placeText(path)}`))
    .join('\n')
function placeText(path: readonly PropertyKey[]): string {
  let text = ''
  for (const part of path)
    text +=
      typeof part === 'number'
        ? `[${part}]`
        : typeof part === 'symbol' || /[^\w$]/.test(part)
          ? `[${JSON.stringify(String(part))}]`
          : `${text === '' ? '' : '.'}${part}`
  return text
}
