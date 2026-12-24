import type { Json } from './tree.ts'

/**
 * A signature is kept as "typed:Ann Lee", or as "ink:" and the lines that were drawn. A line is a run of dots, each
 * four characters: two for across and two for down, in base 36. A stop comes between two lines. Only numbers can be
 * read out of it, so nothing in it can run.
 */
export type Ink = readonly (readonly (readonly [x: number, y: number])[])[]
/** The sheet that is drawn on. */
export const inkSheet = { width: 600, height: 200 } as const
export const mostDots = 2_000
export const longestSigned = 100
const typed = 'typed:',
  ink = 'ink:'

const two = (value: number, most: number): string =>
  Math.round(Math.max(0, Math.min(most, value)))
    .toString(36)
    .padStart(2, '0')
/** What is kept for lines that were drawn. Undefined if there are none, or too many dots. */
export function packInk(lines: Ink): string | undefined {
  const drawn = lines.filter((line) => line.length > 0),
    dots = drawn.reduce((total, line) => total + line.length, 0)
  if (dots === 0 || dots > mostDots) return undefined
  return `${ink}${drawn.map((line) => line.map(([x, y]) => `${two(x, inkSheet.width)}${two(y, inkSheet.height)}`).join('')).join('.')}`
}
/** The lines of a signature that was drawn. Undefined if it was typed, or is none. */
export function inkOf(value: unknown): Ink | undefined {
  if (typeof value !== 'string' || !value.startsWith(ink) || value.length > ink.length + mostDots * 5) return undefined
  const lines: (readonly (readonly [number, number])[])[] = []
  let dots = 0
  for (const line of value.slice(ink.length).split('.')) {
    if (!/^(?:[0-9a-z]{4})+$/.test(line)) return undefined
    const read = (line.match(/.{4}/g) ?? []).map(
      (dot) => [Number.parseInt(dot.slice(0, 2), 36), Number.parseInt(dot.slice(2), 36)] as const,
    )
    if (read.some(([x, y]) => x > inkSheet.width || y > inkSheet.height)) return undefined
    dots += read.length
    lines.push(read)
  }
  return dots > mostDots ? undefined : lines
}
/** The name that was typed as a signature. */
export const signedAs = (value: unknown): string | undefined =>
  typeof value === 'string' && value.startsWith(typed) ? value.slice(typed.length) : undefined
/** What is kept for a signature that came in. Undefined for anything else, also for a name without "typed:". */
export function signatureIn(input: Json): string | undefined {
  const name =
    typeof input === 'object' && input !== null && 'typed' in input && Object.keys(input).length === 1
      ? input.typed
      : signedAs(input)
  if (typeof name === 'string') {
    const plain = name.trim().replaceAll(/\s+/g, ' ')
    return plain === '' || plain.length > longestSigned ? undefined : `${typed}${plain}`
  }
  return inkOf(input) === undefined ? undefined : String(input)
}
/** The way an agent reads it. Lines are not sent along, as they say nothing in words. */
export const signatureShown = (value: unknown): Json => {
  const name = signedAs(value)
  return name === undefined ? { drawn: true } : { typed: name }
}
