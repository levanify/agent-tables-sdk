import { emptyBase, type Row } from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { besideOf, piecesOf, reshaped, spansOf } from './days.ts'

const day = 1_440
test('a record moves as a whole, and keeps its times and how long it takes', () => {
  expect(reshaped({ start: '2026-01-30', end: '2026-02-02' }, 'all', 2 * day)).toEqual({
    start: '2026-02-01',
    end: '2026-02-04',
  })
  expect(reshaped({ start: '2026-01-31T23:30', end: '2026-02-01T01:00' }, 'all', 45)).toEqual({
    start: '2026-02-01T00:15',
    end: '2026-02-01T01:45',
  })
  expect(reshaped({ start: '2026-01-30' }, 'all', -day)).toEqual({ start: '2026-01-29' })
  expect(reshaped({ end: '2026-01-30' }, 'all', day)).toEqual({ end: '2026-01-31' })
  expect(reshaped({}, 'all', day)).toEqual({})
})
test('an end that is pulled stops at the other one, and gives a milestone a length', () => {
  const dates = { start: '2026-01-05', end: '2026-01-09' }
  expect(reshaped(dates, 'end', 3 * day).end).toBe('2026-01-12')
  expect(reshaped(dates, 'end', -30 * day)).toEqual({ start: '2026-01-05', end: '2026-01-05' })
  expect(reshaped(dates, 'start', 30 * day)).toEqual({ start: '2026-01-09', end: '2026-01-09' })
  expect(reshaped({ start: '2026-01-05' }, 'end', 2 * day)).toEqual({ start: '2026-01-05', end: '2026-01-07' })
  expect(reshaped({ start: '2026-01-05' }, 'start', -2 * day)).toEqual({ start: '2026-01-03', end: '2026-01-05' })
  expect(reshaped({ start: '2026-01-05T10:00', end: '2026-01-05' }, 'end', 0).end).toBe('2026-01-05')
})
test('with working days, weekends are skipped and the work stays as long', () => {
  // The 5th of January 2026 is a Monday.
  const week = { start: '2026-01-05', end: '2026-01-09' }
  const move = (by: number) => Object.values(reshaped(week, 'all', by * day, true))
  expect(move(1)).toEqual(['2026-01-06', '2026-01-12'])
  expect(move(-1)).toEqual(['2026-01-02', '2026-01-08'])
  expect(move(7)).toEqual(['2026-01-12', '2026-01-16'])
  expect(move(-14)).toEqual(['2025-12-22', '2025-12-26'])
  // Let go on a Saturday, it starts on the Monday after.
  expect(move(5)).toEqual(['2026-01-12', '2026-01-16'])
  expect(move(16)).toEqual(['2026-01-21', '2026-01-27'])
  expect(reshaped(week, 'end', day, true).end).toBe('2026-01-12')
  expect(reshaped({ start: '2026-01-05', end: '2026-01-12' }, 'end', -day, true).end).toBe('2026-01-09')
  expect(reshaped({ start: '2026-01-10' }, 'all', day, true).start).toBe('2026-01-12')
})

const row = (id: string, start: string, end?: string): Row => ({
  id,
  order: 1,
  number: 1,
  at: '',
  by: '',
  values: { f_a: start, ...(end === undefined ? {} : { f_b: end }) },
})
const about = { order: 1, kind: 'date', time: true } as const,
  view = {
    id: 'v_1',
    name: 'V',
    order: 1,
    kind: 'calendar',
    sorts: [],
    hidden: [],
    widths: {},
    start: 'f_a',
    end: 'f_b',
  } as const,
  table = {
    id: 't_1',
    name: 'T',
    order: 1,
    fields: { f_a: { ...about, id: 'f_a', name: 'A' }, f_b: { ...about, id: 'f_b', name: 'B' } },
    records: {},
    views: {},
  }
const spans = (...rows: readonly Row[]) => spansOf(emptyBase, table, view, rows)
test('times and several days are read from the dates', () => {
  const { spans: found, undated } = spans(
    row('r_long', '2026-01-05T22:00', '2026-01-07T02:00'),
    row('r_short', '2026-01-05T09:30', '2026-01-05T10:00'),
    row('r_open', '2026-01-05T23:30'),
    { ...row('r_none', ''), values: {} },
  )
  expect(undated).toBe(1)
  expect(found.map((one) => [one.row.id, one.last - one.first, one.from, one.to])).toEqual([
    ['r_long', 2, undefined, 0],
    ['r_short', 0, 570, 600],
    ['r_open', 0, 1_410, 1_440],
  ])
})
test('records that meet are drawn on different lines, and beside each other', () => {
  const lines = piecesOf(
    [
      { first: 1, last: 3 },
      { first: 3, last: 9 },
      { first: 4, last: 4 },
      { first: 20, last: 21 },
    ],
    2,
    8,
  )
  expect(lines.map(({ first, last, line }) => [first, last, line])).toEqual([
    [2, 3, 0],
    [3, 8, 1],
    [4, 4, 0],
  ])
  const { spans: found } = spans(
    row('r_1', '2026-01-05T09:00', '2026-01-05T10:00'),
    row('r_2', '2026-01-05T09:30', '2026-01-05T11:00'),
    row('r_3', '2026-01-05T10:00', '2026-01-05T10:30'),
    row('r_4', '2026-01-05T12:00', '2026-01-05T13:00'),
  )
  expect(besideOf(found).map(({ column, columns }) => [column, columns])).toEqual([
    [0, 2],
    [1, 2],
    [0, 2],
    [0, 1],
  ])
})
