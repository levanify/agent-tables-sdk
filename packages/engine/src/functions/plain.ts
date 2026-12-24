import type { Effort, Pattern } from './pattern.ts'

export type Plain = string | number | boolean | null

/** What a formula can ask about the record it is worked out for. */
export interface Place {
  /** A field as text, a number or a check. Undefined if it holds the error of its own formula. */
  readonly field: (id: string) => Plain | undefined
  /** The same field as a list: each option, linked record or rolled up value by itself. */
  readonly list: (id: string) => readonly (Plain | undefined)[]
  readonly id: string
  readonly madeAt: string
  /** The start of this minute. A formula that asks is worked out again in the next one. */
  readonly clock: () => number
  /** The time zone of the base. */
  readonly zone?: string | undefined
  /** Steps that its patterns may take together. */
  readonly effort: number
}

/** Undefined means that it went wrong. People see a blank, and ISERROR sees the difference. */
export type Worked = Plain | undefined
interface About {
  /** The values it takes, as people write them. */
  readonly takes: string
  readonly says: string
  readonly example: string
  /** What the example gives. Left out where that depends on the record or the clock. */
  readonly gives?: string
  readonly least: number
  readonly most: number
  /** Finds what is wrong with values written into the formula. The others are undefined. */
  readonly check?: (written: readonly (Plain | undefined)[]) => string | undefined
}
export type Fn = About &
  (
    | {
        readonly run: (args: readonly Plain[], place: Place) => Worked
        /** Takes each value of a list that another function gives. */
        readonly spreads?: true
      }
    /** Works out only the values it asks for. */
    | {
        readonly late: (
          args: readonly (() => Plain)[],
          trouble: { readonly isIn: (arg: () => Plain) => boolean; readonly make: () => void },
        ) => Worked
      }
    /** Looks for a pattern, which is the second value it takes. */
    | { readonly search: (text: string, pattern: Pattern, effort: Effort, next?: Plain) => Worked }
    /** Takes each value as a list, and may give one. */
    | { readonly over: (lists: readonly (readonly Plain[])[]) => Worked | readonly Plain[] }
  )
export type Fns = Readonly<Record<string, Fn>>

/** The longest text that one function makes. */
export const mostText = 100_000
export const asText = (value: Plain | undefined): string =>
  value === null || value === undefined ? '' : value === true ? 'true' : value === false ? 'false' : String(value)
export function asNumber(value: Plain | undefined): number | null {
  if (typeof value === 'number') return value
  if (typeof value === 'boolean') return value ? 1 : 0
  if (value === null || value === undefined || value.trim() === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}
export const isBlank = (value: Plain | undefined): boolean => asText(value).trim() === ''
export const isTrue = (value: Plain | undefined): boolean =>
  value !== null && value !== undefined && value !== false && value !== 0 && value !== ''
export const finite = (value: number): number | undefined => (Number.isFinite(value) ? value : undefined)
export const numbers = (args: readonly Plain[]): readonly number[] =>
  args.flatMap((arg) => {
    const number = asNumber(arg)
    return number === null ? [] : [number]
  })
/** Works with numbers only. A blank gives a blank, and other text is an error. */
export const numeric =
  (work: (...values: readonly number[]) => number) =>
  (args: readonly Plain[]): Worked => {
    const read = args.map(asNumber)
    if (!read.includes(null)) return finite(work(...(read as readonly number[])))
    return args.some((arg, at) => read[at] === null && !isBlank(arg)) ? undefined : null
  }
export function compare(a: Plain, b: Plain): number {
  const left = asNumber(a),
    right = asNumber(b)
  if (left !== null && right !== null) return left - right
  return asText(a) < asText(b) ? -1 : asText(a) > asText(b) ? 1 : 0
}
/** Joins texts, unless that gets too long. */
export function joined(texts: readonly string[], separator = ''): string | undefined {
  const size = texts.reduce((total, text) => total + text.length + separator.length, 0)
  return size - separator.length > mostText ? undefined : texts.join(separator)
}
