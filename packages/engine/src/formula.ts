import { functions } from './functions/all.ts'
import { type Effort, type Pattern, readPattern } from './functions/pattern.ts'
import { asText, compare, type Fn, joined, numeric, type Place, type Plain, type Worked } from './functions/plain.ts'
import { type Refusal, refuse } from './refusal.ts'

export type Formula =
  | { readonly kind: 'value'; readonly value: Plain }
  | { readonly kind: 'field'; readonly field: string }
  | {
      readonly kind: 'call'
      readonly name: string
      readonly args: readonly Formula[]
      /** The pattern of a REGEX function, read once if it is written in the formula. */
      readonly pattern?: Pattern
    }

/** What a cell shows when its formula makes an ERROR(). */
export const errorShown = '#ERROR!'
/** A few of these make a text of any length, one formula on top of another. */
const longest = 1_000_000

type Sign = (left: Plain, right: Plain) => Worked
const math =
  (work: (a: number, b: number) => number): Sign =>
  (...sides) =>
    numeric((a = 0, b = 0) => work(a, b))(sides)
/** Nothing counts as 0 in a sum, so a blank does not empty the whole result. */
const sum =
  (work: (a: number, b: number) => number): Sign =>
  (a, b) =>
    a === null && b === null ? null : math(work)(a ?? 0, b ?? 0)
const check =
  (passes: (order: number) => boolean): Sign =>
  (a, b) =>
    passes(compare(a, b))
const signs: Readonly<Record<string, Sign>> = {
  '+': sum((a, b) => a + b),
  '-': sum((a, b) => a - b),
  '*': math((a, b) => a * b),
  '/': math((a, b) => a / b),
  '&': (a, b) => {
    const [left, right] = [asText(a), asText(b)]
    return left.length + right.length > longest ? undefined : left + right
  },
  '=': check((order) => order === 0),
  '!=': check((order) => order !== 0),
  '<': check((order) => order < 0),
  '>': check((order) => order > 0),
  '<=': check((order) => order <= 0),
  '>=': check((order) => order >= 0),
}

const token =
  /\s*(?:(\d+(?:\.\d+)?|\.\d+)|"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|\{([^{}]+)\}|([A-Za-z][A-Za-z0-9_]*)|(<=|>=|!=|<>|[-+*/&=<>(),]))/y
type Token = readonly ['number' | 'text' | 'field' | 'word' | 'sign', string]
const levels = [['=', '!=', '<', '>', '<=', '>='], ['&'], ['+', '-'], ['*', '/']] as const
const deepest = 60

/** Reads a formula such as IF({Paid}, "done", {Total} - {Deposit}). */
export function parseFormula(text: string): Formula | Refusal {
  const tokens: Token[] = []
  token.lastIndex = 0
  const end = text.trimEnd().length
  while (token.lastIndex < end) {
    const at = token.lastIndex,
      found = token.exec(text)
    if (found === null) return refuse('invalid', `The formula cannot be read from "${text.slice(at, at + 20).trim()}"`)
    const [, number, double, single, field, word, sign] = found,
      quoted = double ?? single
    if (number !== undefined) tokens.push(['number', number])
    else if (quoted !== undefined) tokens.push(['text', quoted])
    else if (field !== undefined) tokens.push(['field', field.trim()])
    else if (word !== undefined) tokens.push(['word', word.toUpperCase()])
    else tokens.push(['sign', sign === '<>' ? '!=' : (sign ?? '')])
  }
  let at = 0,
    problem: Refusal | undefined,
    isPattern = false
  const nothing: Formula = { kind: 'value', value: null }
  const wrong = (message: string): Formula => {
    problem ??= refuse('invalid', message)
    at = tokens.length
    return nothing
  }
  const takes = (sign: string): boolean => {
    const next = tokens[at]
    if (next?.[0] !== 'sign' || next[1] !== sign) return false
    at++
    return true
  }
  const one = (depth: number): Formula => {
    if (depth > deepest) return wrong('The formula is nested too deeply')
    const next = tokens[at++]
    if (next === undefined) return wrong('The formula stops too early')
    const [kind, said] = next
    if (kind === 'number') return { kind: 'value', value: Number(said) }
    // A pattern keeps its \d, where any other text has a d.
    if (kind === 'text') return { kind: 'value', value: said.replaceAll(isPattern ? /\\(["'\\])/g : /\\(.)/g, '$1') }
    if (kind === 'field') return { kind: 'field', field: said }
    if (kind === 'word') {
      const isBare = said === 'TRUE' || said === 'FALSE' || said === 'BLANK',
        call = functions.get(said)
      if (call === undefined) return wrong(`There is no function ${said}. Put a field in braces: {${said}}`)
      const args: Formula[] = []
      if (!takes('(')) {
        if (!isBare) return wrong(`Write a bracket after ${said}`)
      } else if (!takes(')')) {
        const wasPattern = isPattern
        do {
          isPattern = 'search' in call && args.length === 1
          args.push(level(0, depth + 1))
        } while (takes(','))
        isPattern = wasPattern
        if (!takes(')')) return wrong(`The bracket after ${said} is not closed`)
      }
      if (call.most === 0 && args.length > 0) return wrong(`${said} takes nothing`)
      if (args.length < call.least || args.length > call.most)
        return wrong(`${said} takes ${call.least === call.most ? call.least : `${call.least} to ${call.most}`} values`)
      const mistake = call.check?.(args.map((arg) => (arg.kind === 'value' ? arg.value : undefined)))
      if (mistake !== undefined) return wrong(mistake)
      const [, pattern] = args
      if (!('search' in call) || pattern?.kind !== 'value') return { kind: 'call', name: said, args }
      const read = readPattern(asText(pattern.value))
      return typeof read === 'string' ? wrong(read) : { kind: 'call', name: said, args, pattern: read }
    }
    if (said === '-') return { kind: 'call', name: '-', args: [{ kind: 'value', value: 0 }, one(depth + 1)] }
    if (said === '(') {
      const inside = level(0, depth + 1)
      return takes(')') ? inside : wrong('A bracket is not closed')
    }
    return wrong(`"${said}" is not expected there`)
  }
  function level(index: number, depth: number): Formula {
    const signs: readonly string[] | undefined = levels[index]
    if (signs === undefined) return one(depth)
    let left = level(index + 1, depth)
    for (;;) {
      const next = tokens[at]
      if (next?.[0] !== 'sign' || !signs.includes(next[1])) return left
      at++
      left = { kind: 'call', name: next[1], args: [left, level(index + 1, depth)] }
    }
  }
  const whole = level(0, 0)
  if (problem === undefined && at < tokens.length) wrong(`"${tokens[at]?.[1]}" is not expected there`)
  return problem ?? whole
}
/** Patterns that are made up while working, for example from a field. */
const patterns = new Map<string, Pattern | string>()
function patternOf(text: string): Pattern | string {
  let pattern = patterns.get(text)
  if (pattern === undefined) {
    if (patterns.size > 500) patterns.clear()
    pattern = readPattern(text)
    patterns.set(text, pattern)
  }
  return pattern
}
/** Reading a pattern takes as long as so many of its steps, and as many again for each letter and step it has. */
const toRead = 500,
  perLetter = 40,
  perStep = 8
/** Works a formula out for one record. */
export function work(formula: Formula, place: Place): Plain {
  // 1 is a blank where it went wrong, such as 1 / 0. 2 makes the whole formula an error.
  const went: { wrong: 0 | 1 | 2 } = { wrong: 0 }
  const effort: Effort = { left: place.effort }
  /** What this takes is counted also when it is done already, so a cell gives the same whichever is asked first. */
  function patternIn(text: string): Pattern | undefined {
    effort.left -= toRead + text.length * perLetter
    const pattern = effort.left < 0 ? undefined : patternOf(text)
    return typeof pattern === 'string' ? undefined : pattern
  }
  const noted = (value: Worked): Plain => {
    if (value === undefined && went.wrong === 0) went.wrong = 1
    return value ?? null
  }
  const fromField = (value: Plain | undefined): Plain => {
    if (value === undefined) went.wrong = 2
    return value ?? null
  }
  const trouble = {
    isIn: (arg: () => Plain): boolean => {
      const before = went.wrong
      went.wrong = 0
      arg()
      const isWrong = went.wrong !== 0
      went.wrong = before
      return isWrong
    },
    make: () => {
      went.wrong = 2
    },
  }
  function called(fn: Fn, args: readonly Formula[], ready?: Pattern): Plain | readonly Plain[] {
    if ('late' in fn) {
      return noted(
        fn.late(
          args.map((arg) => () => one(arg)),
          trouble,
        ),
      )
    }
    if ('run' in fn) return noted(fn.run(fn.spreads === true ? args.flatMap(spread) : args.map(one), place))
    if ('search' in fn) {
      const [text = null, written = null, next] = args.map(one),
        pattern = ready ?? patternIn(asText(written))
      effort.left -= (pattern?.size ?? 0) * perStep
      return noted(
        pattern === undefined || effort.left < 0 ? undefined : fn.search(asText(text), pattern, effort, next),
      )
    }
    const given = fn.over(args.map(list))
    return Array.isArray(given) ? (given as readonly Plain[]) : noted(given as Worked)
  }
  /** What a function gives, which is a list for some. */
  const spread = (part: Formula): Plain | readonly Plain[] => {
    const fn = part.kind === 'call' ? functions.get(part.name) : undefined
    return part.kind === 'call' && fn !== undefined ? called(fn, part.args, part.pattern) : one(part)
  }
  const list = (part: Formula): readonly Plain[] =>
    part.kind === 'field' ? place.list(part.field).map(fromField) : [spread(part)].flat()
  function one(part: Formula): Plain {
    if (part.kind === 'value') return part.value
    if (part.kind === 'field') return fromField(place.field(part.field))
    const sign = signs[part.name]
    if (sign !== undefined) {
      const [left, right] = part.args
      return noted(sign(left === undefined ? null : one(left), right === undefined ? null : one(right)))
    }
    const value = spread(part)
    return Array.isArray(value) ? noted(joined(value.map(asText), ', ')) : (value as Plain)
  }
  const value = one(formula)
  return went.wrong === 2 ? errorShown : value
}
/** Swaps the names or IDs in braces, for example to show {f_1} as {Price}. */
export const renameFields = (text: string, to: (field: string) => string): string =>
  text.replaceAll(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\{([^{}]+)\}/g, (all: string, field?: string) =>
    field === undefined ? all : `{${to(field.trim())}}`,
  )
