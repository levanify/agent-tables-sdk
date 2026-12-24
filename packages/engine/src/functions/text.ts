import type { Found } from './pattern.ts'
import { asNumber, asText, type Fns, joined, mostText, type Plain } from './plain.ts'

const sizeOf = (value: Plain | undefined): number => Math.max(0, Math.trunc(asNumber(value) ?? 0))
/** The first letter is 1. Nothing found is 0. */
const placeOf = ([part, text, from]: readonly Plain[]): number =>
  asText(text).indexOf(asText(part), Math.max(0, sizeOf(from) - 1)) + 1

/** New text with $1, $2 and so on, and $& for the whole, as texts and the brackets that go between them. */
function piecesOf(replacement: string): readonly (string | number)[] {
  const pieces: (string | number)[] = []
  let at = 0
  for (const { 0: sign, index } of replacement.matchAll(/\$[$&1-9]/g)) {
    pieces.push(replacement.slice(at, index), sign === '$$' ? '$' : sign === '$&' ? 0 : Number(sign[1]))
    at = index + 2
  }
  return [...pieces, replacement.slice(at)].filter((piece) => piece !== '')
}
const filled = (pieces: readonly (string | number)[], text: string, found: Found): string =>
  pieces
    .map((piece) =>
      typeof piece === 'string'
        ? piece
        : (found[piece * 2] ?? -1) < 0
          ? ''
          : text.slice(found[piece * 2], found[piece * 2 + 1]),
    )
    .join('')

export const text: Fns = {
  CONCATENATE: {
    takes: 'text, [more texts]',
    says: 'Puts texts together, the same as &.',
    example: 'CONCATENATE("Ada", " ", "Lovelace")',
    gives: 'Ada Lovelace',
    least: 1,
    most: 200,
    run: (args) => joined(args.map(asText)),
  },
  LEN: {
    takes: 'text',
    says: 'How many letters the text has.',
    example: 'LEN("quick")',
    gives: '5',
    least: 1,
    most: 1,
    run: ([value]) => asText(value).length,
  },
  UPPER: {
    takes: 'text',
    says: 'The text in capitals.',
    example: 'UPPER("Hello")',
    gives: 'HELLO',
    least: 1,
    most: 1,
    run: ([value]) => asText(value).toUpperCase(),
  },
  LOWER: {
    takes: 'text',
    says: 'The text without capitals.',
    example: 'LOWER("Hello")',
    gives: 'hello',
    least: 1,
    most: 1,
    run: ([value]) => asText(value).toLowerCase(),
  },
  TRIM: {
    takes: 'text',
    says: 'The text without spaces at its start and end.',
    example: 'TRIM("  Hello ")',
    gives: 'Hello',
    least: 1,
    most: 1,
    run: ([value]) => asText(value).trim(),
  },
  LEFT: {
    takes: 'text, count',
    says: 'So many letters from the start.',
    example: 'LEFT("quick brown fox", 5)',
    gives: 'quick',
    least: 2,
    most: 2,
    run: ([value, count]) => asText(value).slice(0, Math.max(0, asNumber(count) ?? 0)),
  },
  RIGHT: {
    takes: 'text, count',
    says: 'So many letters from the end.',
    example: 'RIGHT("quick brown fox", 3)',
    gives: 'fox',
    least: 2,
    most: 2,
    run: ([value, count]) => {
      const size = Math.max(0, asNumber(count) ?? 0)
      return size === 0 ? '' : asText(value).slice(-size)
    },
  },
  MID: {
    takes: 'text, start, count',
    says: 'So many letters from a place in the text. The first letter is 1.',
    example: 'MID("quick brown fox", 7, 5)',
    gives: 'brown',
    least: 3,
    most: 3,
    run: ([value, from, count]) => {
      const start = Math.max(0, sizeOf(from) - 1)
      return asText(value).slice(start, start + sizeOf(count))
    },
  },
  FIND: {
    takes: 'part, text, [start]',
    says: 'Where the part starts in the text. 0 if it is not there. Capitals count.',
    example: 'FIND("fox", "quick brown fox")',
    gives: '13',
    least: 2,
    most: 3,
    run: placeOf,
  },
  SEARCH: {
    takes: 'part, text, [start]',
    says: 'The same as FIND, but blank if it is not there.',
    example: 'SEARCH("World", "Hello World")',
    gives: '7',
    least: 2,
    most: 3,
    run: (args) => placeOf(args) || null,
  },
  REPLACE: {
    takes: 'text, start, count, new text',
    says: 'Puts new text where so many letters were. The first letter is 1.',
    example: 'REPLACE("database", 2, 5, "o")',
    gives: 'dose',
    least: 4,
    most: 4,
    run: ([value, from, count, next]) => {
      const whole = asText(value),
        start = Math.max(0, sizeOf(from) - 1)
      return joined([whole.slice(0, start), asText(next), whole.slice(start + sizeOf(count))])
    },
  },
  SUBSTITUTE: {
    takes: 'text, old text, new text, [which one]',
    says: 'Replaces a text everywhere, or only the first, second and so on.',
    example: 'SUBSTITUTE("gold mold", "old", "et")',
    gives: 'get met',
    least: 3,
    most: 4,
    run: ([value, old, next, which]) => {
      const whole = asText(value),
        was = asText(old)
      if (was === '') return whole
      const parts = whole.split(was),
        only = sizeOf(which)
      if (which === undefined || which === null) return joined(parts, asText(next))
      if (only < 1 || only >= parts.length) return whole
      return joined([parts.slice(0, only).join(was), asText(next), parts.slice(only).join(was)])
    },
  },
  REPT: {
    takes: 'text, count',
    says: 'Repeats the text.',
    example: 'REPT("*", 4)',
    gives: '****',
    least: 2,
    most: 2,
    run: ([value, count]) => {
      const one = asText(value),
        times = sizeOf(count)
      return one.length * times > mostText ? undefined : one === '' ? '' : one.repeat(times)
    },
  },
  T: {
    takes: 'value',
    says: 'The value if it is text, or else blank.',
    example: 'T("only text")',
    gives: 'only text',
    least: 1,
    most: 1,
    run: ([value]) => (typeof value === 'string' ? value : null),
  },
  ENCODE_URL_COMPONENT: {
    takes: 'text',
    says: 'The text as it can go into a web address.',
    example: 'ENCODE_URL_COMPONENT("chicken & waffles")',
    gives: 'chicken%20%26%20waffles',
    least: 1,
    most: 1,
    run: ([value]) =>
      joined([
        encodeURIComponent(asText(value).toWellFormed()).replaceAll(
          /[!'()*]/g,
          (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`,
        ),
      ]),
  },
  REGEX_MATCH: {
    takes: 'text, pattern',
    says: 'True when something in the text fits the pattern.',
    example: 'REGEX_MATCH("Order 1234", "\\d+")',
    gives: 'true',
    least: 2,
    most: 2,
    search: (whole, pattern, effort) => {
      const found = pattern.find(whole, 0, 0, effort)
      return found === 'too much' ? undefined : found !== undefined
    },
  },
  REGEX_EXTRACT: {
    takes: 'text, pattern',
    says: 'The first part of the text that fits the pattern.',
    example: 'REGEX_EXTRACT("Order 1234", "\\d+")',
    gives: '1234',
    least: 2,
    most: 2,
    search: (whole, pattern, effort) => {
      const found = pattern.find(whole, 0, 1, effort)
      return found === 'too much' ? undefined : found === undefined ? null : whole.slice(found[0], found[1])
    },
  },
  REGEX_REPLACE: {
    takes: 'text, pattern, new text',
    says: 'Replaces everything that fits the pattern. $1 is what the first brackets found.',
    example: 'REGEX_REPLACE("Lovelace, Ada", "(\\w+), (\\w+)", "$2 $1")',
    gives: 'Ada Lovelace',
    least: 3,
    most: 3,
    search: (whole, pattern, effort, next) => {
      const put = asText(next)
      effort.left -= put.length * 4
      if (effort.left < 0) return undefined
      const parts: string[] = [],
        pieces = piecesOf(put),
        pairs =
          1 + pieces.reduce<number>((most, piece) => (typeof piece === 'number' ? Math.max(most, piece) : most), 0)
      let size = 0,
        kept = 0,
        from = 0
      while (from <= whole.length) {
        // Each find makes some texts, which takes as long as some steps.
        effort.left -= 8 + pieces.length * 4
        const found = pattern.find(whole, from, pairs, effort)
        if (found === 'too much') return undefined
        if (found === undefined) break
        const start = found[0] ?? 0,
          end = found[1] ?? 0,
          made = filled(pieces, whole, found)
        parts.push(whole.slice(kept, start), made)
        size += start - kept + made.length
        if (size > mostText) return undefined
        kept = end
        // After an empty find, go on behind the next letter.
        from = end > start ? end : end + ((whole.codePointAt(end) ?? 0) > 0xffff ? 2 : 1)
      }
      return joined([...parts, whole.slice(kept)])
    },
  },
}
