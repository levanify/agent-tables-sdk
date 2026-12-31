import { expect, test } from 'vitest'
import { attempt, crm, made } from './base.testing.ts'
import type { RawEdit } from './change.ts'
import { hasStranger } from './people.ts'
import { isRefusal, refuse } from './refusal.ts'

test('a page notices a change that names somebody it has not heard of', () => {
  const base = made({ ...crm, people: { u_ann: { id: 'u_ann', name: 'Ann' }, u_ben: { id: 'u_ben', name: 'Ben' } } }, {
    edit: 'addField',
    table: 'People',
    field: { name: 'Owner', kind: 'person', many: true },
  } as const)
  const page = { ...base, people: { u_ann: { id: 'u_ann', name: 'Ann' } } }
  const isStrange = (edit: RawEdit) => {
    const done = attempt(base, edit)
    if (isRefusal(done)) throw new Error(done.message)
    return hasStranger(page, done.puts)
  }
  const add = (Owner: string[]): RawEdit => ({
    edit: 'addRecords',
    table: 'People',
    records: [{ values: { Name: 'Dee', Owner } }],
  })
  const set = (Owner: string[]): RawEdit => ({
    edit: 'setValues',
    table: 'People',
    records: [{ id: 'r_ada', values: { Owner } }],
  })
  expect([add(['Ann']), add(['Ben']), set(['Ann']), set(['Ann', 'Ben'])].map(isStrange)).toEqual([
    false,
    true,
    false,
    true,
  ])
  expect(isStrange({ edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Name: 'u_ben' } }] })).toBe(
    false,
  )
})
test('a refusal is told from a value that looks like one', () => {
  const refusal = refuse('not_there', 'There is no such table')
  expect(refusal).toMatchObject({ refused: 'not_there', message: 'There is no such table' })
  expect(isRefusal(refusal)).toBe(true)
  // Somebody can write this in a record.
  for (const value of [JSON.parse(JSON.stringify(refusal)), null, 'refused', undefined])
    expect(isRefusal(value)).toBe(false)
})
