import process from 'node:process'
import { type Change, idsFrom, type RawEdit, request } from './change.ts'
import { type Base, base, emptyBase, fieldsOf, type Table, view } from './model.ts'
import { isRefusal } from './refusal.ts'
import { stored } from './schema.ts'
import { find } from './values.ts'

let count = 0
/** A base as it is read from what is stored. */
export const baseIn = stored(base)
export const viewIn = stored(view)
export const ann = { by: 'u_ann', byName: 'Ann', isOwner: true }
export function attempt(base: Base, ...edits: readonly RawEdit[]) {
  return request(base, edits, { id: idsFrom(`test-${count++}`), now: '2026-01-05T10:00:00.000Z', ...ann }, 'owner')
}
/** Makes the edits, or fails the test with the reason. */
export function made(base: Base, ...edits: readonly RawEdit[]): Base {
  const done = attempt(base, ...edits)
  if (isRefusal(done)) throw new Error(done.message)
  return done.base
}
export function tableNamed(base: Base, name: string): Table {
  const table = find('table', base.tables, name)
  if (isRefusal(table)) throw new Error(table.message)
  return table
}
export const fieldNamed = (base: Base, table: string, name: string) => {
  const field = fieldsOf(tableNamed(base, table)).find((one) => one.name === name)
  if (field === undefined) throw new Error(`No field ${name}`)
  return field
}
export const changeFrom = (puts: Change['puts'], revision = 1): Change => ({
  id: `h_${revision}`,
  revision,
  changeId: `change-${revision}`,
  by: 'u_ben',
  byName: 'Ben',
  via: 'web',
  session: 'other',
  at: '',
  says: 'Test',
  puts,
})
/** Companies and the people who work there. */
export const crm: Base = made(
  emptyBase,
  {
    edit: 'addTable',
    id: 't_companies',
    name: 'Companies',
    fields: [{ name: 'Name', kind: 'text' }],
  },
  {
    edit: 'addTable',
    id: 't_people',
    name: 'People',
    fields: [
      { name: 'Name', kind: 'text' },
      { name: 'Stage', kind: 'choice', options: ['Lead', 'Customer', 'Lost'] },
      { name: 'Deal', kind: 'number', format: 'money' },
      { name: 'Next call', kind: 'date' },
      { name: 'Tags', kind: 'choices', options: ['VIP', 'Press'] },
      { name: 'Company', kind: 'link', table: 'Companies' },
      { name: 'Active', kind: 'checkbox' },
    ],
  },
  {
    edit: 'addRecords',
    table: 'Companies',
    records: [
      { id: 'r_acme', values: { Name: 'Acme' } },
      { id: 'r_bolt', values: { Name: 'Bolt' } },
    ],
  },
  {
    edit: 'addRecords',
    table: 'People',
    records: [
      { id: 'r_ada', values: { Name: 'Ada', Stage: 'Lead', Deal: 100.1, 'Next call': '2026-02-01', Company: 'Acme' } },
      {
        id: 'r_bob',
        values: { Name: 'Bob', Stage: 'customer', Deal: '$1,200.20', Tags: 'VIP, Press', Company: ['r_acme'] },
      },
      { id: 'r_cy', values: { Name: 'Cy', Active: true, 'Next call': '2025-12-31' } },
    ],
  },
)
/** How long this process has worked, in milliseconds. Unlike a clock, it does not run while other programs have the computer. */
export function worked(): number {
  const { user, system } = process.cpuUsage()
  return (user + system) / 1_000
}
