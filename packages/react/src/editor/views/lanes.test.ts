import { type Base, type RawEdit, type Table, writeExcel } from '@agent-tables/engine'
import { expect, test } from 'vitest'
import { crm, fieldNamed, made, tableNamed } from '../../../../engine/src/base.testing.ts'
import { readTableFile } from '../read-file.ts'
import { addLane, lanesOf, moveCard, moveLane, renameLane } from './lanes.ts'

const people = (base: Base): Table => tableNamed(base, 'People')
const lanes = (base: Base, field: string) => {
  const table = people(base)
  const rows = Object.values(table.records).sort((a, b) => a.order - b.order)
  return lanesOf(base, table, rows, fieldNamed(base, 'People', field)).map(({ name, rows }) =>
    `${name}: ${rows.map(({ id }) => id.slice(2)).join(' ')}`.trim(),
  )
}
const does = (base: Base, edit: RawEdit | undefined): Base => (edit === undefined ? base : made(base, edit))
const move = (base: Base, field: string, record: string, from: string, to: string, before?: string | null) =>
  made(base, ...moveCard(base, people(base), fieldNamed(base, 'People', field), { record, lane: from }, to, before))

test('a card goes into the place it is dropped, in its own lane or another', () => {
  const stage = fieldNamed(crm, 'People', 'Stage'),
    [lead = '', customer = ''] = stage.kind === 'choice' ? stage.options.map(({ id }) => id) : []
  expect(lanes(crm, 'Stage')).toEqual(['Lead: ada', 'Customer: bob', 'Lost:', ': cy'])
  const before = move(crm, 'Stage', 'r_cy', '', customer, 'r_bob')
  expect(lanes(before, 'Stage')).toEqual(['Lead: ada', 'Customer: cy bob', 'Lost:', ':'])
  expect(lanes(move(before, 'Stage', 'r_cy', customer, customer, null), 'Stage')[1]).toBe('Customer: bob cy')
  expect(lanes(move(before, 'Stage', 'r_ada', lead, ''), 'Stage')[3]).toBe(': ada')
})
test('lanes can be records of a linked table, and only the link of the lane a card leaves goes', () => {
  expect(lanes(crm, 'Company')).toEqual(['Acme: ada bob', 'Bolt:', ': cy'])
  const both = made(crm, {
    edit: 'setValues',
    table: 'People',
    records: [{ id: 'r_ada', values: { Company: ['r_acme', 'r_bolt'] } }],
  })
  const three = made(both, {
    edit: 'addRecords',
    table: 'Companies',
    records: [{ id: 'r_cog', values: { Name: 'Cog' } }],
  })
  expect(lanes(move(three, 'Company', 'r_ada', 'r_acme', 'r_cog'), 'Company')).toEqual([
    'Acme: bob',
    'Bolt: ada',
    'Cog: ada',
    ': cy',
  ])
})
test('lanes are added, renamed and put in another order, and the cards stay in them', () => {
  for (const field of ['Stage', 'Company']) {
    const by = (base: Base) => fieldNamed(base, 'People', field)
    const added = does(crm, addLane(crm, people(crm), by(crm), 'New')),
      keys = lanesOf(added, people(added), Object.values(people(added).records), by(added)),
      own = keys.find(({ name }) => name === 'New')?.key ?? ''
    const renamed = does(added, renameLane(added, people(added), by(added), own, 'Newer')),
      first = does(renamed, moveLane(people(renamed), by(renamed), own, keys[0]?.key ?? null))
    expect(lanes(first, field)).toEqual(['Newer:', ...lanes(crm, field)])
    expect(lanes(does(first, moveLane(people(first), by(first), own, null)), field).at(-2)).toBe('Newer:')
  }
})
test('a file is read by what is in it, whatever its name says', async () => {
  const table = people(crm),
    rows = Object.values(table.records)
  const excel = await writeExcel(crm, [{ table, rows, fields: [fieldNamed(crm, 'People', 'Name')] }])
  expect(await readTableFile(new File([excel], 'people.csv'))).toMatchObject({
    isTyped: true,
    sheets: [{ name: 'People', rows: [['Name'], ['Ada'], ['Bob'], ['Cy']] }],
  })
  expect(await readTableFile(new File(['Name\tAge\nAda\t36\n'], 'people.tsv'))).toEqual({
    isTyped: false,
    sheets: [
      {
        name: 'people',
        rows: [
          ['Name', 'Age'],
          ['Ada', '36'],
        ],
      },
    ],
  })
  const wide = new Uint8Array([0xff, 0xfe, ...[...'A\tB'].flatMap((letter) => [letter.charCodeAt(0), 0])])
  expect(await readTableFile(new File([wide], 'a.txt'))).toMatchObject({ sheets: [{ rows: [['A', 'B']] }] })
  expect(await readTableFile(new File(['PK\u0003\u0004 broken'], 'a.xlsx'))).toHaveProperty('message')
})
