import { emptyBase, type Field, fieldsOf, isRefusal, type RawEdit, type Table } from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { MemoryBase } from '../memory-base.ts'
import { draftOf, partsOf } from './dialogs/field-parts.tsx'

const me = { id: 'u_ann', name: 'Ann' }
function start(...fields: readonly object[]) {
  const host = new MemoryBase({ base: emptyBase, me })
  const edits: RawEdit[] = [
    { edit: 'addTable', id: 't_other', name: 'Other', fields: [{ name: 'Name', kind: 'text' }] },
    { edit: 'addTable', id: 't_main', name: 'Main', fields: [{ name: 'Name', kind: 'text' }, ...fields] },
  ]
  const done = host.edit(edits)
  if (isRefusal(done)) throw new Error(done.message)
  const table = (): Table => {
    const found = host.view().base.tables['t_main']
    if (found === undefined) throw new Error('No table')
    return found
  }
  const field = (): Field => {
    const found = fieldsOf(table()).at(-1)
    if (found === undefined) throw new Error('No field')
    return found
  }
  return { host, table, field }
}
const rule = { rules: [{ field: 'Name', test: 'is', value: 'A' }] }
const toOther = { name: 'Link', kind: 'link', table: 'Other' }

test.each([
  [{ kind: 'text', default: 'A', description: 'About' }],
  [{ kind: 'email', unique: true }],
  [{ kind: 'long', rich: true, default: '# Notes' }],
  [{ kind: 'number', format: 'percent', bar: true, lowest: 0, highest: 1, default: 0.5, grouped: false }],
  [{ kind: 'rating', most: 10, icon: 'flag', default: 7 }],
  [{ kind: 'checkbox', default: true }],
  [{ kind: 'date', time: true, look: 'mdy', half: true, default: 'today+7' }],
  [{ kind: 'choice', options: ['A', 'B'], default: 'B' }],
  [{ kind: 'choices', options: ['A', 'B'], default: ['A', 'B'] }],
  [{ kind: 'person', many: true, default: ['me'] }],
  [{ kind: 'duration', seconds: true, default: '1:30' }],
  [{ kind: 'barcode', code: 'ean13' }],
  [{ kind: 'counter', prefix: 'INV-', digits: 4 }],
  [{ kind: 'changedAt', fields: ['Name'] }],
  [{ kind: 'button', label: 'Go', address: '"https://example.com/" & {Name}' }],
  [{ kind: 'lookup', link: 'Link', field: 'Name', filter: rule }],
  [{ kind: 'rollup', link: 'Link', field: 'Name', how: 'unique', filter: rule }],
  [{ kind: 'link', table: 'Other', single: true, filter: rule }],
  [{ kind: 'location', default: 'Office (1.3521, 103.8198)' }],
  [{ kind: 'signature', description: 'Of the driver' }],
  [{ kind: 'match', table: 'Other', pairs: [{ here: 'Name', there: 'Name' }], field: 'Name', filter: rule }],
])('opening the settings of %o and saving them changes nothing', (settings) => {
  const { host, table, field } = start(toOther, { name: 'Any', ...settings }),
    was = field()
  const options = 'options' in was ? was.options.map((option) => ({ ...option, key: option.id })) : []
  const parts = partsOf(was.kind, draftOf(host.view().base, table(), was), options, false)
  const done = host.edit([{ edit: 'changeField', table: 't_main', field: was.id, kind: was.kind, ...parts }])
  if (isRefusal(done)) expect(done.message).toBe('That changes nothing')
  expect(field()).toEqual(was)
})
