import { expect, test } from 'vitest'
import { attempt, crm, made, tableNamed } from './base.testing.ts'
import { type Done, type RawEdit, undoOf } from './change.ts'
import { type Base, emptyBase } from './model.ts'
import { isRefusal } from './refusal.ts'

const clients = made(
  emptyBase,
  {
    edit: 'addTable',
    name: 'Clients',
    fields: [
      { name: 'Name', kind: 'text' },
      { id: 'f_amount', name: 'Amount', kind: 'text' },
      { id: 'f_stage', name: 'Stage', kind: 'choice', options: ['New'] },
    ],
  },
  {
    edit: 'addRecords',
    table: 'Clients',
    records: [
      { id: 'r_1', values: { Amount: '5' } },
      { id: 'r_2', values: {} },
    ],
  },
)
const done = (base: Base, edit: RawEdit): Done => {
  const change = attempt(base, edit)
  if (isRefusal(change)) throw new Error(change.message)
  return change
}
const write = (record: string, field: string, value: unknown): RawEdit => ({
  edit: 'setValues',
  table: 'Clients',
  records: [{ id: record, values: { [field]: value } }],
  newOptions: true,
})
const builtOn = { refused: 'changed_since', message: expect.stringContaining('can no longer be undone') }
const addNote: RawEdit = { edit: 'addField', table: 'Clients', field: { name: 'Note', kind: 'long' } }
const toNumber: RawEdit = { edit: 'changeField', table: 'Clients', field: 'Amount', kind: 'number' }

test('a new field that somebody has filled is not undone', () => {
  const added = done(clients, addNote)
  expect(undoOf(added.base, added)).toMatchObject({ base: clients })
  expect(undoOf(made(added.base, write('r_1', 'Note', 'An hour of notes')), added)).toMatchObject(builtOn)
  // Once it is blank again, nothing would be lost.
  const blank = made(added.base, write('r_1', 'Note', 'A slip'), write('r_1', 'Note', null))
  expect(isRefusal(undoOf(blank, added))).toBe(false)
})
test('a new option that somebody else has chosen is not undone', () => {
  const chosen = done(clients, write('r_1', 'Stage', 'Won'))
  expect(undoOf(chosen.base, chosen)).toMatchObject({ base: clients })
  expect(undoOf(made(chosen.base, write('r_2', 'Stage', 'Won')), chosen)).toMatchObject(builtOn)
  // Somebody who chose what was there before is not in the way.
  const other = undoOf(made(chosen.base, write('r_2', 'Stage', 'New')), chosen)
  if (isRefusal(other)) throw new Error(other.message)
  const { records } = tableNamed(other.base, 'Clients')
  expect([records.r_1?.values.f_stage, records.r_2?.values.f_stage]).toEqual([undefined, expect.any(String)])
})
test('a new kind that somebody has written in is not undone', () => {
  const changed = done(clients, toNumber)
  expect(undoOf(changed.base, changed)).toMatchObject({ base: clients })
  expect(undoOf(made(changed.base, write('r_2', 'Amount', 9)), changed)).toMatchObject(builtOn)
  expect(isRefusal(undoOf(made(changed.base, write('r_2', 'Name', 'Bob')), changed))).toBe(false)
})
test.each<RawEdit>([
  { edit: 'deleteTable', table: 'Companies' },
  { edit: 'deleteField', table: 'People', field: 'Company' },
])('$edit is undone, also when a link went to a record that was deleted before', (edit) => {
  const before = made(crm, { edit: 'deleteRecords', table: 'Companies', records: ['r_acme'] }),
    change = done(before, edit)
  expect(undoOf(change.base, change)).toMatchObject({ base: { tables: before.tables } })
})
