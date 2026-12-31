import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { attempt, crm, fieldNamed, made, tableNamed } from './base.testing.ts'
import { cell } from './cells.ts'
import { describeBase, describeRecords } from './describe.ts'

// Late in the evening of the 4th in UTC, it is already the 5th in Singapore and still midday in New York.
beforeEach(() => void vi.useFakeTimers({ now: new Date('2026-03-04T17:30:00Z') }))
afterEach(() => void vi.useRealTimers())

const withDays = made(
  crm,
  { edit: 'addField', table: 'People', field: { name: 'Today', kind: 'formula', formula: 'TODAY()' } },
  { edit: 'addField', table: 'People', field: { name: 'Now', kind: 'formula', formula: 'NOW()' } },
  { edit: 'addField', table: 'People', field: { name: 'Made', kind: 'madeAt' } },
  { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { 'Next call': '2026-03-05' } }] },
)
const inZone = (zone: string | null) => made(withDays, { edit: 'setTimeZone', zone })
const due = (base: typeof crm) =>
  describeRecords(
    base,
    { table: 'People', filter: { match: 'all', rules: [{ field: 'Next call', test: 'is', value: 'today' }] } },
    0,
    5,
  )
test('a day starts when it does in the time zone of the base', () => {
  const singapore = inZone('Asia/Singapore'),
    row = tableNamed(singapore, 'People').records.r_ada
  if (row === undefined) throw new Error('No Ada')
  const at = (base: typeof crm, field: string) =>
    cell(base, tableNamed(base, 'People'), row, fieldNamed(base, 'People', field))
  expect([at(withDays, 'Today'), at(singapore, 'Today')]).toEqual(['2026-03-04', '2026-03-05'])
  expect(at(singapore, 'Now')).toBe('2026-03-05T01:30+08:00')
  // Ada was made at 10:00 in UTC.
  expect(at(singapore, 'Made')).toBe('2026-01-05T18:00:00.000+08:00')
  expect(at(inZone('America/New_York'), 'Made')).toBe('2026-01-05T05:00:00.000-05:00')
  expect(due(singapore)).toMatchObject({ records: [{ id: 'r_ada' }] })
  expect(due(withDays)).toMatchObject({ records: [] })
})
test('a time zone has to be one, and can be taken away', () => {
  expect(attempt(crm, { edit: 'setTimeZone', zone: 'Mars/Base' })).toMatchObject({ refused: 'invalid' })
  expect(describeBase(inZone('Asia/Singapore'))).toMatchObject({ timeZone: 'Asia/Singapore' })
  expect(made(inZone('Asia/Singapore'), { edit: 'setTimeZone', zone: null })).not.toHaveProperty('zone')
})
