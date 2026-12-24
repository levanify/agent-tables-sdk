import { asText, type Fns, joined, type Plain } from './plain.ts'

const isThere = (value: Plain): boolean => value !== null && value !== ''

export const lists: Fns = {
  ARRAYJOIN: {
    takes: 'list, [separator]',
    says: 'Puts the values of a list together, with ", " between them if left out.',
    example: 'ARRAYJOIN({Tags}, "; ")',
    least: 1,
    most: 2,
    over: ([values = [], separator]) =>
      joined(values.map(asText), separator === undefined ? ', ' : asText(separator[0])),
  },
  ARRAYUNIQUE: {
    takes: 'list',
    says: 'The list with each value only once.',
    example: 'ARRAYUNIQUE({Cities})',
    least: 1,
    most: 1,
    over: ([values = []]) => [...new Set(values)],
  },
  ARRAYCOMPACT: {
    takes: 'list',
    says: 'The list without its blanks.',
    example: 'ARRAYCOMPACT({Notes})',
    least: 1,
    most: 1,
    over: ([values = []]) => values.filter(isThere),
  },
  ARRAYFLATTEN: {
    takes: 'list',
    says: 'The list in one level, without its blanks. Lists have one level here already.',
    example: 'ARRAYFLATTEN({Notes})',
    least: 1,
    most: 1,
    over: ([values = []]) => values.filter(isThere),
  },
  ARRAYSLICE: {
    takes: 'list, start, [end]',
    says: 'Part of a list. The first value is 1, and -1 is the last.',
    example: 'ARRAYSLICE({Tags}, 1, 2)',
    least: 2,
    most: 3,
    over: ([values = [], from = [], to]) => {
      const place = (value: Plain | undefined) => (typeof value === 'number' ? Math.trunc(value) : undefined),
        start = place(from[0]),
        end = to === undefined ? values.length : place(to[0])
      if (start === undefined || end === undefined) return undefined
      return values.slice(
        start < 0 ? start : Math.max(0, start - 1),
        end < 0 ? Math.max(0, values.length + end + 1) : end,
      )
    },
  },
}
