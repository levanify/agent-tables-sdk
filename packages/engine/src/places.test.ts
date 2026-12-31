import { describe, expect, test } from 'vitest'
import { baseFromFile, fileOfBase } from './base-file.ts'
import { cell, textOf } from './cells.ts'
import type { RawEdit } from './change.ts'
import { readCsv, tableFromCsv, writeCsv } from './csv.ts'
import { describeBase, describeRecords } from './describe.ts'
import { readExcel, tablesFromSheets, writeExcel } from './excel.ts'
import { type Answers, asked, openForm, submission } from './forms.ts'
import { type Base, base as baseShape, emptyBase, fieldsOf, recordsOf } from './model.ts'
import { pointOf } from './places.ts'
import { groups, query } from './query.ts'
import { isRefusal } from './refusal.ts'
import { stored } from './schema.ts'
import { inkOf, packInk } from './signatures.ts'
import { attempt, fieldNamed, made, tableNamed, worked } from './testing.ts'
import { valueIn } from './values.ts'

const refusal = (result: ReturnType<typeof attempt>): string => (isRefusal(result) ? result.message : 'done')
const shops: Base = made(
  emptyBase,
  {
    edit: 'addTable',
    id: 't_shops',
    name: 'Shops',
    fields: [
      { name: 'Name', kind: 'text' },
      { name: 'Where', kind: 'location' },
      { name: 'Signed', kind: 'signature' },
    ],
  },
  {
    edit: 'addRecords',
    table: 'Shops',
    records: [
      { id: 'r_sg', values: { Name: 'Marina', Where: 'Marina Bay (1.2834, 103.8607)' } },
      { id: 'r_jb', values: { Name: 'Johor', Where: '1.4927, 103.7414' } },
      {
        id: 'r_ny',
        values: { Name: 'York', Where: { address: '5th Avenue\nNew York', latitude: 40.7128, longitude: -74.006 } },
      },
      { id: 'r_no', values: { Name: 'Later', Where: 'Somewhere in Perth' } },
      { id: 'r_blank', values: { Name: 'None' } },
    ],
  },
)
const shown = (base: Base, record: string, field: string, table = 'Shops'): string => {
  const of = tableNamed(base, table),
    row = of.records[record],
    one = fieldNamed(base, table, field)
  if (row === undefined) throw new Error('No record')
  return textOf(base, one, cell(base, of, row, one), of)
}
const found = (base: Base, ask: object, table = 'Shops') => {
  const read = describeRecords(base, { table, ...ask }, 0, 100)
  if (isRefusal(read)) throw new Error(read.message)
  return read.records.map(({ id }) => id)
}
const set = (id: string, values: object, table = 'Shops'): RawEdit => ({
  edit: 'setValues',
  table,
  records: [{ id, values }],
})

describe('locations', () => {
  test.each([
    ['1.3521, 103.8198', '1.3521, 103.8198'],
    [' -33.86785 ,151.20732 ', '-33.86785, 151.20732'],
    ['1.3521° N, 103.8198° E', '1.3521, 103.8198'],
    ['33.8679° S, 74° W', '-33.8679, -74'],
    ['Office (1.35210000001, 103.8198)', 'Office (1.3521, 103.8198)'],
    ['Block 5 (Annex) (1.3, 103.8)', 'Block 5 (Annex) (1.3, 103.8)'],
    ['12 Main Street, 4th floor', '12 Main Street, 4th floor'],
    ['12 Main Street\r\nOxford', '12 Main Street, Oxford'],
    [{ address: 'Office', latitude: 1.3521, longitude: 103.8198 }, 'Office (1.3521, 103.8198)'],
    [{ latitude: -0.0000001, longitude: 0 }, '0, 0'],
    [{ address: 'Only words' }, 'Only words'],
    // Moving a place gives it a new point and keeps its name.
    [{ address: 'Office (1, 2)', latitude: 3, longitude: 4 }, 'Office (3, 4)'],
  ])('%o is kept as %s', (input, kept) => {
    expect(valueIn(shops, fieldNamed(shops, 'Shops', 'Where'), input)).toBe(kept)
  })
  test.each(['91, 10', '10, 181', 'Office (103.8198, 1.3521)', { latitude: 1 }, { address: 5 }, { x: 1 }, ['1', '2']])(
    '%o is refused, with what fits',
    (input) => expect(refusal(attempt(shops, set('r_sg', { Where: input })))).toContain('1.3521, 103.8198'),
  )
  test('nothing can make reading one slow', () => {
    const started = worked()
    for (const text of ['('.repeat(900), ' '.repeat(900), '1'.repeat(900), 'a ('.repeat(300), '1,'.repeat(450)])
      pointOf(text)
    expect(worked() - started).toBeLessThan(200)
    expect(refusal(attempt(shops, set('r_sg', { Where: 'a'.repeat(1_001) })))).toContain('at most 1000')
  })
  test('filters by having a point and by distance, and sorts by the text', () => {
    const by = (rule: object) => found(shops, { filter: { rules: [{ field: 'Where', ...rule }] } })
    expect(by({ test: 'hasPoint' })).toEqual(['r_sg', 'r_jb', 'r_ny'])
    expect(by({ test: 'noPoint' })).toEqual(['r_no', 'r_blank'])
    expect(by({ test: 'near', value: '1.3521, 103.8198', to: 10 })).toEqual(['r_sg'])
    expect(by({ test: 'near', value: 'Here (1.3521, 103.8198)', to: 30 })).toEqual(['r_sg', 'r_jb'])
    // A rule that is not finished lets everything pass.
    expect(by({ test: 'near', value: '1.3521, 103.8198' })).toHaveLength(5)
    expect(by({ test: 'contains', value: 'bay' })).toEqual(['r_sg'])
    expect(found(shops, { sorts: [{ field: 'Where', down: false }] })).toEqual([
      'r_jb',
      'r_ny',
      'r_sg',
      'r_no',
      'r_blank',
    ])
  })
  test('a rule about places is checked, and an agent reads it back the way it wrote it', () => {
    const view = (rule: object): RawEdit => ({
      edit: 'addView',
      table: 'Shops',
      name: 'Close',
      filter: { rules: [rule] },
    })
    const near = { field: 'Where', test: 'near', value: '1.3521, 103.8198', to: 10 }
    expect(describeBase(made(shops, view(near))).tables[0]?.views[1]).toMatchObject({ filter: { rules: [near] } })
    expect(refusal(attempt(shops, view({ ...near, value: 'Perth' })))).toContain('near needs a point')
    expect(refusal(attempt(shops, view({ ...near, to: -1 })))).toContain('kilometres')
    expect(refusal(attempt(shops, view({ field: 'Name', test: 'hasPoint' })))).toContain('not a location')
    // The field can become another kind. The view still opens and can still be changed.
    const other = made(
      shops,
      view(near),
      { edit: 'changeField', table: 'Shops', field: 'Where', kind: 'text' },
      { edit: 'changeView', table: 'Shops', view: 'Close', name: 'Closer', hidden: ['Where'] },
    )
    expect(found(other, { view: 'Closer' })).toEqual(['r_sg'])
  })
  test('formulas read degrees and distances', () => {
    const base = made(
      shops,
      { edit: 'addField', table: 'Shops', field: { name: 'North', kind: 'formula', formula: 'LATITUDE({Where})' } },
      {
        edit: 'addField',
        table: 'Shops',
        field: { name: 'Far', kind: 'formula', formula: 'ROUND(DISTANCE({Where}, "1.3521, 103.8198"), 1)' },
      },
    )
    expect(shown(base, 'r_ny', 'North')).toBe('40.7128')
    expect(shown(base, 'r_no', 'North')).toBe('')
    expect(shown(base, 'r_sg', 'Far')).toBe('8.9')
    expect(shown(base, 'r_no', 'Far')).toBe('')
  })
  test('goes out as CSV and Excel and comes back as it was', async () => {
    const table = tableNamed(shops, 'Shops'),
      rows = recordsOf(table),
      text = writeCsv(shops, table, rows)
    expect(readCsv(text)[1]).toEqual(['Marina', 'Marina Bay (1.2834, 103.8607)', ''])
    const back = tableFromCsv('Back', 't_back', text)
    if (isRefusal(back)) throw new Error(back.message)
    const read = made(
      emptyBase,
      ...back,
      { edit: 'changeField', table: 'Back', field: 'Where', kind: 'location' },
      { edit: 'addView', table: 'Back', name: 'Map', kind: 'map' },
    )
    const at = (field: string, from = read) =>
      recordsOf(tableNamed(from, 'Back')).map(({ id }) => shown(from, id, field, 'Back'))
    expect(at('Where')).toEqual(rows.map(({ id }) => shown(shops, id, 'Where')))
    const sheets = await readExcel(
      await writeExcel(shops, [{ table, rows: rows.slice(0, 3), fields: fieldsOf(table), name: 'Back' }]),
    )
    if (isRefusal(sheets)) throw new Error(sheets.message)
    const edits = tablesFromSheets(emptyBase, sheets, () => 't_back')
    if (isRefusal(edits)) throw new Error(edits.message)
    const again = made(emptyBase, ...edits.edits)
    // Every value has a point, so the column is a location by itself.
    expect(fieldNamed(again, 'Back', 'Where').kind).toBe('location')
    expect(at('Where', again)).toEqual(rows.slice(0, 3).map(({ id }) => shown(shops, id, 'Where')))
  })
  test('text that a spreadsheet would run is made safe', () => {
    const base = made(shops, set('r_sg', { Where: '=HYPERLINK("https://example.com") (1, 2)' }))
    expect(writeCsv(base, tableNamed(base, 'Shops'), recordsOf(tableNamed(base, 'Shops')))).toContain('"\'=HYPERLINK')
  })
  test('a form can ask for one', () => {
    const base = made(shops, {
      edit: 'addForm',
      id: 'm_ask',
      table: 'Shops',
      name: 'Ask',
      open: true,
      questions: [{ field: 'Name' }, { field: 'Where' }, { field: 'Signed', required: true }],
    })
    const open = openForm(base, 'm_ask')
    if (isRefusal(open)) throw new Error(open.message)
    expect(asked(open, {}).questions).toHaveLength(3)
    const sent = (answers: Answers) => {
      const done = submission(open, answers)
      return isRefusal(done) ? done.message : 'done'
    }
    const [name, where, signed] = fieldsOf(tableNamed(base, 'Shops')).map(({ id }) => id) as [string, string, string]
    expect(sent({ [name]: 'A', [where]: '1.3, 103.8', [signed]: 'typed:Ann' })).toBe('done')
    expect(sent({ [name]: 'A', [where]: '1.3, 203.8', [signed]: 'typed:Ann' })).toContain('needs an address')
    expect(sent({ [name]: 'A', [signed]: '<svg onload=alert(1)>' })).toContain('needs a signature')
    expect(sent({ [name]: 'A' })).not.toBe('done')
  })
})

const drawing = packInk([
  [
    [0, 0],
    [300, 100],
    [600, 200],
  ],
  [[10, 190]],
])
describe('signatures', () => {
  test('lines come back as they were drawn, and only as numbers', () => {
    expect(drawing).toBe('ink:00008c2sgo5k.0a5a')
    expect(inkOf(drawing)).toEqual([
      [
        [0, 0],
        [300, 100],
        [600, 200],
      ],
      [[10, 190]],
    ])
    expect(packInk([])).toBeUndefined()
    expect(packInk([Array.from({ length: 2_001 }, () => [1, 1] as const)])).toBeUndefined()
  })
  const signed = made(
    shops,
    set('r_sg', { Signed: drawing }),
    set('r_jb', { Signed: { typed: '  Ann   Lee ' } }),
    set('r_ny', { Signed: 'typed:Ben' }),
  )
  test.each([
    'Signed',
    'Ann',
    '<svg onload="alert(1)"></svg>',
    'ink:',
    'ink:zzzz',
    'ink:0000..0000',
    'ink:0000 0000',
    `ink:${'0000'.repeat(2_001)}`,
    `typed:${'a'.repeat(101)}`,
    'typed:  ',
    { typed: 'Ann', more: 1 },
    { ink: 'x' },
    5,
  ])('%o is no signature', (input) =>
    expect(refusal(attempt(shops, set('r_sg', { Signed: input })))).toContain('needs a signature'),
  )
  test('in words it is only "Signed", and an agent reads who typed it', () => {
    expect(['r_sg', 'r_jb', 'r_no'].map((id) => shown(signed, id, 'Signed'))).toEqual(['Signed', 'Signed', ''])
    const table = tableNamed(signed, 'Shops'),
      csv = readCsv(writeCsv(signed, table, recordsOf(table)))
    expect(csv.slice(1).map((row) => row[2])).toEqual(['Signed', 'Signed', 'Signed', '', ''])
    const read = describeRecords(signed, { table: 'Shops' }, 0, 3)
    if (isRefusal(read)) throw new Error(read.message)
    expect(read.records.map(({ values }) => values.Signed)).toEqual([
      { drawn: true },
      { typed: 'Ann Lee' },
      { typed: 'Ben' },
    ])
    const base = made(signed, {
      edit: 'addField',
      table: 'Shops',
      field: { name: 'Says', kind: 'formula', formula: 'IF({Signed}, "By " & {Signed}, "Not yet")' },
    })
    expect([shown(base, 'r_sg', 'Says'), shown(base, 'r_no', 'Says')]).toEqual(['By Signed', 'Not yet'])
  })
  test('all signed records are one group, and a filter finds those that are not signed', () => {
    const table = tableNamed(signed, 'Shops'),
      made = groups(signed, table, recordsOf(table), fieldNamed(signed, 'Shops', 'Signed'))
    expect(made.map(({ name, rows }) => [name, rows.length])).toEqual([
      ['Signed', 3],
      ['', 2],
    ])
    expect(found(signed, { filter: { rules: [{ field: 'Signed', test: 'empty' }] } })).toEqual(['r_no', 'r_blank'])
  })
  test('a base that leaves as a file takes places along and signatures not', () => {
    const file = JSON.parse(JSON.stringify(fileOfBase('Shops', signed)))
    expect(JSON.stringify(file)).not.toMatch(/ink:|typed:/)
    const back = baseFromFile(file, 'u_ann')
    if (isRefusal(back)) throw new Error(back.message)
    expect(shown(back.base, 'r_sg', 'Where')).toBe('Marina Bay (1.2834, 103.8607)')
  })
})

describe('fields that find records by equal values', () => {
  const match = {
    name: 'Price',
    kind: 'match',
    table: 'Prices',
    pairs: [{ here: 'Code', there: 'Code' }],
    field: 'Price',
  }
  const orders = made(
    emptyBase,
    {
      edit: 'addTable',
      id: 't_prices',
      name: 'Prices',
      fields: [
        { name: 'Code', kind: 'text' },
        { name: 'Price', kind: 'number', format: 'money' },
        { name: 'Country', kind: 'choice', options: ['SG', 'MY'] },
        { name: 'From', kind: 'date' },
      ],
    },
    {
      edit: 'addTable',
      id: 't_orders',
      name: 'Orders',
      fields: [
        { name: 'Name', kind: 'text' },
        { name: 'Code', kind: 'text' },
        { name: 'Place', kind: 'text' },
        { name: 'Count', kind: 'number' },
      ],
    },
    {
      edit: 'addRecords',
      table: 'Prices',
      records: [
        { id: 'r_p1', values: { Code: 'A1', Price: 10, Country: 'SG', From: '2026-01-01' } },
        { id: 'r_p2', values: { Code: 'a1 ', Price: 7.5, Country: 'MY', From: '2026-02-01' } },
        { id: 'r_p3', values: { Code: 'B2', Price: 20, Country: 'SG' } },
        { id: 'r_p4', values: { Price: 99 } },
      ],
    },
    {
      edit: 'addRecords',
      table: 'Orders',
      records: [
        { id: 'r_o1', values: { Name: 'One', Code: ' a1', Place: 'my', Count: 20 } },
        { id: 'r_o2', values: { Name: 'Two', Code: 'B2', Place: 'SG', Count: 10 } },
        { id: 'r_o3', values: { Name: 'Three', Code: 'C3' } },
        { id: 'r_o4', values: { Name: 'Four' } },
      ],
    },
  )
  const add = (parts: object, table = 'Orders'): RawEdit => ({ edit: 'addField', table, field: { ...match, ...parts } })
  const prices = (base: Base, field = 'Price') =>
    ['r_o1', 'r_o2', 'r_o3', 'r_o4'].map((id) => shown(base, id, field, 'Orders'))

  test('shows the values, looking the way the other field does', () => {
    const base = made(orders, add({}))
    expect(prices(base)).toEqual(['$10.00, $7.50', '$20.00', '', ''])
    const read = describeRecords(base, { table: 'Orders', ids: ['r_o1'] }, 0, 1)
    expect(read).toMatchObject({ records: [{ values: { Price: [10, 7.5] } }] })
    expect(refusal(attempt(base, set('r_o1', { Price: 5 }, 'Orders')))).toContain('worked out by itself')
  })
  test('compares up to three pairs, counts only what passes, and takes values together', () => {
    const pairs = [...match.pairs, { here: 'Place', there: 'Country' }]
    const base = made(
      orders,
      add({ pairs }),
      add({ name: 'Total', how: 'sum' }),
      add({ name: 'How many', how: 'count', field: undefined }),
      add({ name: 'Cheap', filter: { rules: [{ field: 'Price', test: 'less', value: 9 }] } }),
      add({ name: 'Newest', field: 'From', how: 'max' }),
      add({ name: 'By number', pairs: [{ here: 'Count', there: 'Price' }], field: 'Code' }),
    )
    expect(prices(base)).toEqual(['$7.50', '$20.00', '', ''])
    expect(prices(base, 'Total')).toEqual(['$17.50', '$20.00', '$0.00', ''])
    expect(prices(base, 'How many')).toEqual(['2', '1', '0', ''])
    expect(prices(base, 'Cheap')).toEqual(['$7.50', '', '', ''])
    expect(prices(base, 'Newest')).toEqual(['2026-02-01', '', '', ''])
    expect(prices(base, 'By number')).toEqual(['B2', 'A1', '', ''])
    // It follows every change.
    expect(prices(made(base, set('r_p3', { Code: 'C3' }, 'Prices')), 'Total')).toEqual([
      '$17.50',
      '$0.00',
      '$20.00',
      '',
    ])
  })
  test('formulas, filters, sorts and exports use it as a lookup or rollup', () => {
    const base = made(orders, add({}), add({ name: 'Total', how: 'sum' }), {
      edit: 'addField',
      table: 'Orders',
      field: { name: 'Double', kind: 'formula', formula: '{Total} * 2' },
    })
    expect(prices(base, 'Double')).toEqual(['35', '40', '0', ''])
    expect(found(base, { filter: { rules: [{ field: 'Total', test: 'more', value: 18 }] } }, 'Orders')).toEqual([
      'r_o2',
    ])
    expect(found(base, { sorts: [{ field: 'Total', down: true }] }, 'Orders')).toEqual(['r_o2', 'r_o1', 'r_o3', 'r_o4'])
    const table = tableNamed(base, 'Orders')
    expect(readCsv(writeCsv(base, table, recordsOf(table)))[1]?.slice(4)).toEqual(['$10.00, $7.50', '17.5', '35'])
  })
  test('people, records, days and checks are compared as what they are', () => {
    const people = { u_ann: { id: 'u_ann', name: 'Ann' } }
    const linked = made(
      { ...orders, people },
      { edit: 'addField', table: 'Orders', field: { name: 'Item', kind: 'link', table: 'Prices' } },
      { edit: 'addField', table: 'Orders', field: { name: 'Who', kind: 'person' } },
      { edit: 'addField', table: 'Orders', field: { name: 'Due', kind: 'date', time: true } },
      { edit: 'addField', table: 'Orders', field: { name: 'Paid', kind: 'checkbox' } },
      { edit: 'addTable', name: 'Notes', fields: [{ name: 'Note', kind: 'text' }] },
      { edit: 'addField', table: 'Notes', field: { name: 'Item', kind: 'link', table: 'Prices' } },
      { edit: 'addField', table: 'Notes', field: { name: 'Who', kind: 'text' } },
      { edit: 'addField', table: 'Notes', field: { name: 'Day', kind: 'date' } },
      { edit: 'addField', table: 'Notes', field: { name: 'Done', kind: 'checkbox' } },
      set('r_o1', { Item: 'B2', Who: 'Ann', Due: '2026-01-05T09:30', Paid: true }, 'Orders'),
      {
        edit: 'addRecords',
        table: 'Notes',
        records: [
          { values: { Note: 'Item', Item: 'B2' } },
          { values: { Note: 'Who', Who: 'ann' } },
          { values: { Note: 'Day', Day: '2026-01-05', Done: true } },
        ],
      },
      ...['Item:Item', 'Who:Who', 'Due:Day', 'Paid:Done'].map((pair) => {
        const [here = '', there = ''] = pair.split(':')
        return add({ name: `By ${here}`, table: 'Notes', field: 'Note', pairs: [{ here, there }] })
      }),
    )
    const by = (name: string) => shown(linked, 'r_o1', `By ${name}`, 'Orders')
    expect([by('Item'), by('Who'), by('Due'), by('Paid')]).toEqual(['Item', 'Who', 'Day', 'Day'])
    expect(shown(linked, 'r_o2', 'By Paid', 'Orders')).toBe('Item, Who')
  })
  test('an agent reads it back with names, and can change every part', () => {
    const base = made(orders, add({ how: 'sum', filter: { rules: [{ field: 'Price', test: 'more', value: 1 }] } })),
      told = () =>
        describeBase(now)
          .tables.find(({ name }) => name === 'Orders')
          ?.fields.find(({ name }) => name === 'Price')
    let now = base
    expect(told()).toMatchObject({
      ...match,
      how: 'sum',
      filter: { rules: [{ field: 'Price', test: 'more', value: 1 }] },
    })
    const change = (parts: object): RawEdit => ({ edit: 'changeField', table: 'Orders', field: 'Price', ...parts })
    now = made(base, change({ how: null, from: 'Country', filter: null }))
    expect(told()).toMatchObject({ field: 'Country' })
    expect(told()).not.toHaveProperty('how')
    expect(told()).not.toHaveProperty('filter')
    expect(prices(now)).toEqual(['SG, MY', 'SG', '', ''])
    now = made(base, change({ fromTable: 'Orders', pairs: [{ here: 'Name', there: 'Name' }], from: 'Count' }))
    expect(told()).toMatchObject({ table: 'Orders', field: 'Count' })
    expect(prices(now)).toEqual(['20', '10', '0', '0'])
    expect(prices(made(base, change({ kind: 'text' })))).toEqual(['17.5', '20', '0', ''])
  })
  test.each([
    [{ pairs: undefined }, 'pairs of fields'],
    [{ pairs: [] }, 'pairs'],
    [{ pairs: Array(4).fill(match.pairs[0]) }, 'pairs'],
    [{ table: undefined }, 'table to look in'],
    [{ table: 'Nothing' }, 'no table "Nothing"'],
    [{ pairs: [{ here: 'Code', there: 'Nothing' }] }, 'no field "Nothing"'],
    [{ field: 'Nothing' }, 'no field "Nothing"'],
  ])('%o is refused', (parts, reason) => expect(refusal(attempt(orders, add(parts)))).toContain(reason))
  test('what it needs can be deleted, and what shows it stays usable', () => {
    const base = made(orders, add({}), add({ name: 'Total', how: 'sum' }), {
      edit: 'addView',
      table: 'Orders',
      name: 'Dear',
      filter: { rules: [{ field: 'Total', test: 'more', value: 15 }] },
      sorts: [{ field: 'Total' }],
    })
    const deletions: readonly RawEdit[] = [
      { edit: 'deleteTable', table: 'Prices' },
      { edit: 'deleteField', table: 'Orders', field: 'Code' },
      { edit: 'deleteField', table: 'Prices', field: 'Price' },
    ]
    for (const gone of deletions) {
      const next = made(base, gone)
      expect(prices(next)).toEqual(['', '', '', ''])
      expect(prices(next, 'Total')).toEqual(['', '', '', ''])
      expect(() => describeBase(next)).not.toThrow()
      expect(found(next, { view: 'Dear' }, 'Orders')).toEqual([])
      // It can still be renamed, and its view changed.
      made(next, { edit: 'changeField', table: 'Orders', field: 'Total', name: 'Sum' })
      made(next, { edit: 'changeView', table: 'Orders', view: 'Dear', name: 'All', filter: null })
    }
  })
  test('the copy of a table looks in itself where the first one did', () => {
    const base = made(
      orders,
      add({ table: 'Orders', pairs: [{ here: 'Name', there: 'Name' }], field: 'Count' }),
      { edit: 'duplicateTable', table: 'Orders', id: 't_copy', name: 'Copy' },
      set('r_o1', { Count: 1 }, 'Orders'),
    )
    expect(fieldNamed(base, 'Copy', 'Price')).toMatchObject({ table: 't_copy' })
    const [first] = recordsOf(tableNamed(base, 'Copy'))
    expect(shown(base, first?.id ?? '', 'Price', 'Copy')).toBe('20')
  })
  test('fields that need each other end as blanks', () => {
    const self = { table: 'Orders', pairs: [{ here: 'Code', there: 'Code' }] }
    const base = made(
      orders,
      add({ ...self, name: 'A', field: 'Count', how: 'sum' }),
      { edit: 'addField', table: 'Orders', field: { name: 'F', kind: 'formula', formula: '{A} + 1' } },
      { edit: 'changeField', table: 'Orders', field: 'A', from: 'F' },
      // Compared by a field that is worked out from the match itself.
      add({ name: 'B', table: 'Orders', pairs: [{ here: 'Code', there: 'F' }], field: 'Name' }),
      { edit: 'addField', table: 'Orders', field: { name: 'G', kind: 'formula', formula: '{B} & "x"' } },
      { edit: 'changeField', table: 'Orders', field: 'B', pairs: [{ here: 'Code', there: 'G' }], from: 'G' },
    )
    expect(() => describeRecords(base, { table: 'Orders' }, 0, 100)).not.toThrow()
    expect(prices(base, 'B')).toEqual(['', '', '', ''])
  })
  test('a balance that starts from the record before works through any number of records', () => {
    const count = 5_000,
      size = { edit: 'addRecords', table: 'Lines' }
    const base = made(
      emptyBase,
      {
        edit: 'addTable',
        id: 't_lines',
        name: 'Lines',
        fields: [
          { name: 'Line', kind: 'number' },
          { name: 'Amount', kind: 'number' },
          { name: 'Before', kind: 'formula', formula: '{Line} - 1' },
        ],
      },
      {
        edit: 'addField',
        table: 'Lines',
        field: {
          ...match,
          name: 'Carried',
          table: 'Lines',
          pairs: [{ here: 'Before', there: 'Line' }],
          field: 'Amount',
          how: 'sum',
        },
      },
      {
        edit: 'addField',
        table: 'Lines',
        field: { name: 'Balance', kind: 'formula', formula: '{Carried} + {Amount}' },
      },
      { edit: 'changeField', table: 'Lines', field: 'Carried', from: 'Balance' },
      ...Array.from({ length: count / 1_000 }, (_, part) => ({
        ...size,
        records: Array.from({ length: 1_000 }, (_, at) => ({
          id: `r_${part * 1_000 + at + 1}`,
          values: { Line: part * 1_000 + at + 1, Amount: 2 },
        })),
      })),
    )
    // The last one first, so that nothing before it is known yet.
    expect(shown(base, `r_${count}`, 'Balance', 'Lines')).toBe(String(count * 2))
  })
  test('40,000 records on both sides', () => {
    const count = 40_000
    const many = (table: string, letter: string, values: (at: number) => object): readonly RawEdit[] =>
      Array.from({ length: count / 1_000 }, (_, part) => ({
        edit: 'addRecords',
        table,
        records: Array.from({ length: 1_000 }, (_, at) => ({
          id: `r_${letter}${part * 1_000 + at}`,
          values: values(part * 1_000 + at),
        })),
      }))
    const filled = made(
      orders,
      add({ how: 'sum' }),
      add({ name: 'Same place', pairs: [{ here: 'Place', there: 'Country' }], how: 'sum' }),
      ...many('Prices', 'x', (at) => ({ Code: `C-${at}`, Price: at, Country: 'SG' })),
      ...many('Orders', 'y', (at) => ({ Name: `Order ${at}`, Code: `c-${count - 1 - at}`, Place: 'SG' })),
    )
    const time = (base: Base, field: string) => {
      const table = tableNamed(base, 'Orders'),
        one = fieldNamed(base, 'Orders', field),
        started = worked()
      const total = recordsOf(table).reduce((sum, row) => sum + Number(cell(base, table, row, one) ?? 0), 0)
      return { total, took: worked() - started }
    }
    const first = time(filled, 'Price'),
      // Each of these takes together all 40,000 of the other side.
      shared = time(filled, 'Same place'),
      // An edit of an order leaves the prices alone.
      after = time(made(filled, set('r_y1', { Name: 'New' }, 'Orders')), 'Price')
    expect(first.total).toBe((count * (count - 1)) / 2 + 37.5)
    expect(after.total).toBe(first.total)
    expect(shared.total).toBeGreaterThan(first.total)
    expect(Math.max(first.took, shared.took, after.took)).toBeLessThan(2_000)
  }, 60_000)
})

describe('maps', () => {
  const map = (parts: object = {}): RawEdit => ({ edit: 'addView', table: 'Shops', name: 'Map', kind: 'map', ...parts })
  const viewOf = (base: Base, name = 'Map') => describeBase(base).tables[0]?.views.find((view) => view.name === name)
  test('a map finds a location by itself, and says which one', () => {
    expect(viewOf(made(shops, map()))).toMatchObject({ kind: 'map', place: 'Where' })
    expect(refusal(attempt(shops, map({ place: 'Name' })))).toContain('not a location')
    expect(refusal(attempt(shops, map({ kind: 'grid', place: 'Where' })))).toContain('Only a map has "place"')
    const two = made(
      shops,
      { edit: 'addField', table: 'Shops', field: { name: 'Store room', kind: 'location' } },
      map(),
      { edit: 'changeView', table: 'Shops', view: 'Map', place: 'Store room' },
    )
    expect(viewOf(two)).toMatchObject({ place: 'Store room' })
  })
  test('it stays usable when its location goes, and shows the records again when that comes back', () => {
    const base = made(shops, map(), { edit: 'deleteField', table: 'Shops', field: 'Where' })
    expect(viewOf(base)).not.toHaveProperty('place')
    const next = made(
      base,
      { edit: 'changeView', table: 'Shops', view: 'Map', name: 'Atlas' },
      { edit: 'addField', table: 'Shops', field: { name: 'Place', kind: 'location' } },
      { edit: 'changeView', table: 'Shops', view: 'Atlas', place: 'Place' },
    )
    expect(viewOf(next, 'Atlas')).toMatchObject({ place: 'Place' })
  })
  test('what was saved before any of this still opens, and what is saved now opens again', () => {
    const base = made(shops, map(), set('r_sg', { Signed: 'typed:Ann' }))
    expect(stored(baseShape)(JSON.parse(JSON.stringify(base)))).toEqual(JSON.parse(JSON.stringify(base)))
    const table = tableNamed(base, 'Shops')
    expect(query(base, table, {})).toHaveLength(5)
  })
})
