import { type Refusal, refuse } from './refusal.ts'

export type Plain = string | number | boolean | null
type Call = (args: readonly Plain[]) => Plain
export type Formula =
  | { readonly kind: 'value'; readonly value: Plain }
  | { readonly kind: 'field'; readonly field: string }
  | { readonly kind: 'call'; readonly name: string; readonly args: readonly Formula[] }

export const asText = (value: Plain | undefined): string =>
  value === null || value === undefined ? '' : value === true ? 'true' : value === false ? 'false' : String(value)
function asNumber(value: Plain | undefined): number | null {
  if (typeof value === 'number') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value === null || value === undefined || value.trim() === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}
const isTrue = (value: Plain | undefined): boolean =>
  value !== null && value !== undefined && value !== false && value !== 0 && value !== ''
const finite = (value: number): number | null => (Number.isFinite(value) ? value : null)
const numbers = (args: readonly Plain[]): readonly number[] =>
  args.flatMap((arg) => {
    const number = asNumber(arg)
    return number === null ? [] : [number]
  })
const math =
  (work: (a: number, b: number) => number): Call =>
  ([a, b]) => {
    const left = asNumber(a),
      right = asNumber(b)
    return left === null || right === null ? null : finite(work(left, right))
  }
/** Nothing counts as 0 in a sum, so a blank does not empty the whole result. */
const sum =
  (work: (a: number, b: number) => number): Call =>
  ([a, b]) =>
    a === null && b === null ? null : math(work)([a ?? 0, b ?? 0])
export function compare(a: Plain, b: Plain): number {
  const left = asNumber(a),
    right = asNumber(b)
  if (left !== null && right !== null) return left - right
  return asText(a) < asText(b) ? -1 : asText(a) > asText(b) ? 1 : 0
}
const check =
  (passes: (order: number) => boolean): Call =>
  ([a, b]) =>
    passes(compare(a ?? null, b ?? null))
const day = (value: Plain | undefined): Date | undefined => {
  const date = new Date(asText(value))
  return value === null || value === undefined || Number.isNaN(date.getTime()) ? undefined : date
}
const datePart =
  (part: (date: Date) => number): Call =>
  ([value]) => {
    const date = day(value)
    return date === undefined ? null : part(date)
  }
const daysIn = 86_400_000

const calls: Readonly<Record<string, { readonly least: number; readonly most: number; readonly run: Call }>> = {
  '+': { least: 2, most: 2, run: sum((a, b) => a + b) },
  '-': { least: 2, most: 2, run: sum((a, b) => a - b) },
  '*': { least: 2, most: 2, run: math((a, b) => a * b) },
  '/': { least: 2, most: 2, run: math((a, b) => a / b) },
  '&': { least: 2, most: 2, run: ([a, b]) => asText(a) + asText(b) },
  '=': { least: 2, most: 2, run: check((order) => order === 0) },
  '!=': { least: 2, most: 2, run: check((order) => order !== 0) },
  '<': { least: 2, most: 2, run: check((order) => order < 0) },
  '>': { least: 2, most: 2, run: check((order) => order > 0) },
  '<=': { least: 2, most: 2, run: check((order) => order <= 0) },
  '>=': { least: 2, most: 2, run: check((order) => order >= 0) },
  IF: { least: 2, most: 3, run: ([test, yes, no]) => (isTrue(test) ? yes : no) ?? null },
  AND: { least: 1, most: 50, run: (args) => args.every(isTrue) },
  OR: { least: 1, most: 50, run: (args) => args.some(isTrue) },
  NOT: { least: 1, most: 1, run: ([value]) => !isTrue(value) },
  SUM: { least: 1, most: 50, run: (args) => numbers(args).reduce((a, b) => a + b, 0) },
  MIN: { least: 1, most: 50, run: (args) => finite(Math.min(...numbers(args))) },
  MAX: { least: 1, most: 50, run: (args) => finite(Math.max(...numbers(args))) },
  ROUND: {
    least: 1,
    most: 2,
    run: ([value, digits]) => {
      const number = asNumber(value),
        by = 10 ** Math.max(-10, Math.min(10, Math.trunc(asNumber(digits) ?? 0)))
      return number === null ? null : finite((Math.sign(number) * Math.round(Math.abs(number) * by * (1 + 2e-16))) / by)
    },
  },
  ABS: { least: 1, most: 1, run: ([value]) => (asNumber(value) === null ? null : Math.abs(asNumber(value) ?? 0)) },
  LEN: { least: 1, most: 1, run: ([value]) => asText(value).length },
  UPPER: { least: 1, most: 1, run: ([value]) => asText(value).toUpperCase() },
  LOWER: { least: 1, most: 1, run: ([value]) => asText(value).toLowerCase() },
  TRIM: { least: 1, most: 1, run: ([value]) => asText(value).trim() },
  LEFT: { least: 2, most: 2, run: ([value, count]) => asText(value).slice(0, Math.max(0, asNumber(count) ?? 0)) },
  RIGHT: {
    least: 2,
    most: 2,
    run: ([value, count]) => {
      const size = Math.max(0, asNumber(count) ?? 0)
      return size === 0 ? '' : asText(value).slice(-size)
    },
  },
  CONTAINS: {
    least: 2,
    most: 2,
    run: ([value, part]) => asText(value).toLowerCase().includes(asText(part).toLowerCase()),
  },
  TODAY: { least: 0, most: 0, run: () => new Date().toISOString().slice(0, 10) },
  YEAR: { least: 1, most: 1, run: datePart((date) => date.getUTCFullYear()) },
  MONTH: { least: 1, most: 1, run: datePart((date) => date.getUTCMonth() + 1) },
  DAY: { least: 1, most: 1, run: datePart((date) => date.getUTCDate()) },
  DAYS: {
    least: 2,
    most: 2,
    run: ([to, from]) => {
      const end = day(to),
        start = day(from)
      return end === undefined || start === undefined
        ? null
        : Math.floor(end.getTime() / daysIn) - Math.floor(start.getTime() / daysIn)
    },
  },
  ADDDAYS: {
    least: 2,
    most: 2,
    run: ([value, count]) => {
      const date = day(value),
        next = new Date((date?.getTime() ?? Number.NaN) + (asNumber(count) ?? 0) * daysIn)
      return Number.isNaN(next.getTime()) ? null : next.toISOString().slice(0, 10)
    },
  },
}
export const functionNames = Object.keys(calls).filter((name) => /^[A-Z]/.test(name))

const token = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|"((?:[^"\\]|\\.)*)"|\{([^{}]+)\}|([A-Za-z]+)|(<=|>=|!=|<>|[-+*/&=<>(),]))/y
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
    const [, number, quoted, field, word, sign] = found
    if (number !== undefined) tokens.push(['number', number])
    else if (quoted !== undefined) tokens.push(['text', quoted.replaceAll(/\\(.)/g, '$1')])
    else if (field !== undefined) tokens.push(['field', field.trim()])
    else if (word !== undefined) tokens.push(['word', word.toUpperCase()])
    else tokens.push(['sign', sign === '<>' ? '!=' : (sign ?? '')])
  }
  let at = 0,
    problem: Refusal | undefined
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
    if (kind === 'text') return { kind: 'value', value: said }
    if (kind === 'field') return { kind: 'field', field: said }
    if (kind === 'word') {
      if (said === 'TRUE' || said === 'FALSE') return { kind: 'value', value: said === 'TRUE' }
      if (said === 'BLANK') {
        if (takes('(') && !takes(')')) return wrong('BLANK takes nothing')
        return nothing
      }
      const call = Object.hasOwn(calls, said) ? calls[said] : undefined
      if (call === undefined) return wrong(`There is no function ${said}. Put a field in braces: {${said}}`)
      if (!takes('(')) return wrong(`Write a bracket after ${said}`)
      const args: Formula[] = []
      if (!takes(')')) {
        do args.push(level(0, depth + 1))
        while (takes(','))
        if (!takes(')')) return wrong(`The bracket after ${said} is not closed`)
      }
      if (args.length < call.least || args.length > call.most)
        return wrong(`${said} takes ${call.least === call.most ? call.least : `${call.least} to ${call.most}`} values`)
      return { kind: 'call', name: said, args }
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
export function work(formula: Formula, fieldNow: (field: string) => Plain): Plain {
  if (formula.kind === 'value') return formula.value
  if (formula.kind === 'field') return fieldNow(formula.field)
  // Only the side that counts is worked out, so IF can guard against a loop.
  if (formula.name === 'IF') {
    const [test, yes, no] = formula.args
    const side = test !== undefined && isTrue(work(test, fieldNow)) ? yes : no
    return side === undefined ? null : work(side, fieldNow)
  }
  return calls[formula.name]?.run(formula.args.map((arg) => work(arg, fieldNow))) ?? null
}
/** Swaps the names or IDs in braces, for example to show {f_1} as {Price}. */
export const renameFields = (text: string, to: (field: string) => string): string =>
  text.replaceAll(/"(?:[^"\\]|\\.)*"|\{([^{}]+)\}/g, (all: string, field?: string) =>
    field === undefined ? all : `{${to(field.trim())}}`,
  )
