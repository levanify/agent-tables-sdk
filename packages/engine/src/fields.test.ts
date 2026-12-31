import { describe, expect, test } from 'vitest'
import { ann, attempt, crm, fieldNamed, made, tableNamed } from './base.testing.ts'
import { cell, safeAddress, textOf } from './cells.ts'
import { idsFrom, type RawEdit, readChange, request, undoOf } from './change.ts'
import { writeCsv } from './csv.ts'
import { describeBase, describeRecords } from './describe.ts'
import { edits } from './edits/all.ts'
import { asked, openForm } from './forms.ts'
import { type Base, base as baseShape, fieldsOf, kinds, recordsOf } from './model.ts'
import { groups, query } from './query.ts'
import { isRefusal } from './refusal.ts'
import { stored } from './schema.ts'
import { meet } from './tree.ts'

const people = { u_ann: { id: 'u_ann', name: 'Ann' }, u_ben: { id: 'u_ben', name: 'Ben' } }
const known: Base = { ...crm, people }
const shown = (base: Base, table: string, record: string, field: string): string => {
  const of = tableNamed(base, table),
    row = of.records[record],
    one = fieldNamed(base, table, field)
  if (row === undefined) throw new Error('No record')
  return textOf(base, one, cell(base, of, row, one), of)
}
const refusal = (result: ReturnType<typeof attempt>): string => (isRefusal(result) ? result.message : 'done')
const add = (field: object, table = 'People'): RawEdit => ({ edit: 'addField', table, field })
const change = (field: string, parts: object, table = 'People'): RawEdit => ({
  edit: 'changeField',
  table,
  field,
  ...parts,
})
const set = (id: string, values: object, table = 'People'): RawEdit => ({
  edit: 'setValues',
  table,
  records: [{ id, values }],
})
const newRecord = (id: string, values: object, table = 'People'): RawEdit => ({
  edit: 'addRecords',
  table,
  records: [{ id, values }],
})
const read = (base: Base, ask: object = {}, table = 'People') => {
  const found = describeRecords(base, { table, ...ask }, 0, 100)
  if (isRefusal(found)) throw new Error(found.message)
  return found.records
}
const valuesOf = (base: Base, id: string, table = 'People') =>
  read(base, {}, table).find((one) => one.id === id)?.values
const described = (base: Base, field: string, table = 'People') =>
  describeBase(base)
    .tables.find(({ name }) => name === table)
    ?.fields.find(({ name }) => name === field)
/** The same edits, by somebody else or at another time. */
const later = (base: Base, now: string, who: object, ...all: readonly RawEdit[]) => {
  const done = request(base, all, { id: idsFrom(now), ...ann, ...who, now }, 'editor')
  if (isRefusal(done)) throw new Error(done.message)
  return done
}
const ben = { by: 'u_ben', byName: 'Ben' }
const csv = (base: Base) =>
  writeCsv(
    base,
    tableNamed(base, 'People'),
    recordsOf(tableNamed(base, 'People')),
    fieldsOf(tableNamed(base, 'People')),
  )

describe('people', () => {
  const base = made(
    known,
    add({ name: 'Owner', kind: 'person', many: true }),
    set('r_ada', { Owner: 'ann, Ben' }),
    set('r_bob', { Owner: [{ id: 'u_ben', name: 'Ben' }] }),
  )
  test('are kept by ID and shown, found, sorted, grouped and exported by name', () => {
    expect(tableNamed(base, 'People').records.r_ada?.values[fieldNamed(base, 'People', 'Owner').id]).toEqual([
      'u_ann',
      'u_ben',
    ])
    expect(shown(base, 'People', 'r_ada', 'Owner')).toBe('Ann, Ben')
    expect(valuesOf(base, 'r_bob')?.Owner).toEqual([{ id: 'u_ben', name: 'Ben' }])
    expect(read(base, { search: 'ben' }).map(({ id }) => id)).toEqual(['r_ada', 'r_bob'])
    expect(read(base, { filter: { rules: [{ field: 'Owner', test: 'anyOf', value: ['Ann'] }] } })).toHaveLength(1)
    const table = tableNamed(base, 'People')
    expect(
      groups(base, table, query(base, table, {}), fieldNamed(base, 'People', 'Owner'))
        .map(({ name }) => name)
        .slice(0, 2),
    ).toEqual(['Ann', 'Ben'])
    expect(csv(base)).toContain('"Ann, Ben"')
    expect(describeBase(base)).toMatchObject({ people: [{ id: 'u_ann', name: 'Ann' }, { id: 'u_ben' }] })
  })
  test('who has left still has a name, but gets no new work', () => {
    const left: Base = { ...base, people: { ...people, u_ben: { ...people.u_ben, gone: true } } }
    expect(shown(left, 'People', 'r_bob', 'Owner')).toBe('Ben')
    expect(refusal(attempt(left, set('r_cy', { Owner: 'Ben' })))).toContain('Nobody called "Ben"')
    const starts = made(left, change('Owner', { default: ['me', 'u_ben'] }), newRecord('r_dot', { Name: 'Dot' }))
    expect(shown(starts, 'People', 'r_dot', 'Owner')).toBe('Ann')
  })
  test('one person means one person', () => {
    const one = made(base, change('Owner', { many: false }))
    expect(shown(one, 'People', 'r_ada', 'Owner')).toBe('Ann')
    expect(refusal(attempt(one, set('r_ada', { Owner: ['Ann', 'Ben'] })))).toContain('one person')
  })
  test('the maker is a person who can be renamed, and an old record keeps the name it has', () => {
    const now = made(known, add({ name: 'Maker', kind: 'madeBy' }), newRecord('r_new', { Name: 'New' }))
    expect(tableNamed(now, 'People').records.r_new?.by).toBe('u_ann')
    const renamed: Base = { ...now, people: { ...people, u_ann: { id: 'u_ann', name: 'Anna' } } }
    expect(shown(renamed, 'People', 'r_new', 'Maker')).toBe('Anna')
    expect(shown(renamed, 'People', 'r_ada', 'Maker')).toBe('Ann')
    const agent = later(
      known,
      '2026-02-01T00:00:00.000Z',
      { by: 'u_ann', byName: 'Claude for Ann' },
      newRecord('r_ai', {}),
    )
    expect(tableNamed(agent.base, 'People').records.r_ai?.by).toBe('Claude for Ann')
  })
})

describe('last changed', () => {
  const base = made(
    known,
    add({ name: 'At', kind: 'changedAt' }),
    add({ name: 'By', kind: 'changedBy' }),
    add({ name: 'Stage by', kind: 'changedBy', fields: ['Stage'] }),
  )
  const next = later(base, '2026-03-01T09:00:00.000Z', ben, set('r_ada', { Deal: 5 }))
  test('shows who and when, and before any change who made it', () => {
    expect(shown(base, 'People', 'r_ada', 'At')).toBe('2026-01-05 10:00')
    expect(shown(next.base, 'People', 'r_ada', 'At')).toBe('2026-03-01 09:00')
    expect(shown(next.base, 'People', 'r_ada', 'By')).toBe('Ben')
  })
  test('only counts the fields it watches', () => {
    expect(shown(next.base, 'People', 'r_ada', 'Stage by')).toBe('Ann')
    expect(shown(next.base, 'People', 'r_cy', 'Stage by')).toBe('')
    const staged = later(next.base, '2026-03-02T09:00:00.000Z', ben, set('r_ada', { Stage: 'Lost' }))
    expect(shown(staged.base, 'People', 'r_ada', 'Stage by')).toBe('Ben')
    expect(described(base, 'Stage by')).toMatchObject({ fields: ['Stage'] })
  })
  test('two people on other fields of a record do not clash, and each can undo', () => {
    const other = later(base, '2026-03-01T10:00:00.000Z', ann, set('r_ada', { Name: 'Ada L' }))
    expect(meet(next.puts, other.puts)).toBe(false)
    const both = later(next.base, '2026-03-01T10:00:00.000Z', ann, set('r_ada', { Name: 'Ada L' }))
    const undone = undoOf(both.base, next)
    if (isRefusal(undone)) throw new Error(undone.message)
    expect(valuesOf(undone.base, 'r_ada')).toMatchObject({ Name: 'Ada L', Deal: 100.1 })
  })
  test('writing what is there already is no change', () => {
    expect(refusal(attempt(base, set('r_ada', { Name: 'Ada' })))).toBe('That changes nothing')
  })
})

describe('lengths of time', () => {
  const base = made(crm, add({ name: 'Took', kind: 'duration' }))
  test.each([
    ['1:30', '1:30'],
    ['90m', '1:30'],
    ['1h 30m', '1:30'],
    ['45', '0:45'],
    [5400, '1:30'],
  ])('%s reads as %s', (typed, says) => {
    const now = made(base, set('r_ada', { Took: typed }))
    expect(shown(now, 'People', 'r_ada', 'Took')).toBe(says)
    expect(valuesOf(now, 'r_ada')?.Took).toBe(says)
  })
  test('what is no length of time is refused, and seconds are never lost', () => {
    expect(refusal(attempt(base, set('r_ada', { Took: '5months' })))).toContain('1:30, 90m')
    const exact = made(base, set('r_ada', { Took: '0:01:05' }))
    expect(shown(exact, 'People', 'r_ada', 'Took')).toBe('0:01')
    expect(valuesOf(exact, 'r_ada')?.Took).toBe('0:01:05')
    expect(csv(exact)).toContain('0:01:05')
  })
})

describe('numbers, ratings, counters and dates', () => {
  test('a number can have limits and no thousands separator', () => {
    const base = made(crm, change('Deal', { lowest: 10, highest: 2000, grouped: false }))
    expect(refusal(attempt(base, set('r_ada', { Deal: 5 })))).toContain('$10.00 to $2000.00')
    expect(shown(base, 'People', 'r_bob', 'Deal')).toBe('$1200.20')
    expect(described(base, 'Deal')).toMatchObject({ lowest: 10, highest: 2000, grouped: false })
    expect(described(made(base, change('Deal', { lowest: null })), 'Deal')).not.toHaveProperty('lowest')
    // A rule may ask for more than the field takes.
    expect(read(base, { filter: { rules: [{ field: 'Deal', test: 'more', value: 5 }] } })).toHaveLength(2)
  })
  test('new limits leave the values alone', () => {
    expect(shown(made(crm, change('Deal', { highest: 500 })), 'People', 'r_bob', 'Deal')).toBe('$1,200.20')
  })
  test('a rating is out of 5 until it says otherwise', () => {
    const base = made(crm, add({ name: 'Stars', kind: 'rating' }))
    expect(refusal(attempt(base, set('r_ada', { Stars: 6 })))).toContain('1 to 5')
    const ten = made(base, change('Stars', { most: 10, icon: 'heart' }), set('r_ada', { Stars: 9 }))
    expect(described(ten, 'Stars')).toMatchObject({ most: 10, icon: 'heart' })
    expect(shown(made(ten, change('Stars', { most: 3 })), 'People', 'r_ada', 'Stars')).toBe('3')
  })
  test('a counter can look like INV-0042 and stays a number', () => {
    const base = made(crm, add({ name: 'No', kind: 'counter', prefix: 'INV-', digits: 4 }))
    expect(shown(base, 'People', 'r_bob', 'No')).toBe('INV-0002')
    expect(valuesOf(base, 'r_bob')?.No).toBe(2)
    expect(csv(base)).toContain('INV-0002')
  })
  test('the look of a date does not change what agents read', () => {
    const base = made(crm, change('Next call', { look: 'dmy' }))
    expect(valuesOf(base, 'r_ada')?.['Next call']).toBe('2026-02-01')
    expect(described(base, 'Next call')).toMatchObject({ look: 'dmy' })
  })
})

describe('buttons', () => {
  const button = { name: 'Site', kind: 'button', label: 'Go', address: '"https://example.com/?q=" & {Name}' }
  test('open an address made from the record', () => {
    const base = made(crm, add(button))
    expect(valuesOf(base, 'r_ada')?.Site).toBe('https://example.com/?q=Ada')
    expect(described(base, 'Site')).toMatchObject({ label: 'Go', address: button.address })
  })
  test.each(['"javascript:alert(1)"', '"data:text/html," & {Name}', '" JavaScript:" & {Name}', '"/local"'])(
    'the address %s is refused',
    (address) => expect(refusal(attempt(crm, add({ ...button, address })))).toContain('https://'),
  )
  test('an address that comes from the record is checked for each record', () => {
    const base = made(
      crm,
      add({ ...button, address: '{Name}' }),
      set('r_ada', { Name: 'javascript:alert(1)' }),
      set('r_bob', { Name: 'http://example.com/a' }),
    )
    expect(valuesOf(base, 'r_ada')?.Site).toBeFalsy()
    expect(valuesOf(base, 'r_bob')?.Site).toBe('http://example.com/a')
    for (const bad of ['java\nscript:alert(1)', 'vbscript:x', 'file:///etc/passwd', 'data:text/html,x'])
      expect(safeAddress(bad)).toBeUndefined()
  })
  test('a deleted field does not stop the button from being renamed', () => {
    const base = made(
      crm,
      add({ ...button, address: '"https://example.com/" & {Deal}' }),
      { edit: 'deleteField', table: 'People', field: 'Deal' },
      change('Site', { name: 'Web' }),
    )
    expect(shown(base, 'People', 'r_ada', 'Web')).toBeDefined()
  })
})

describe('lookups and rollups', () => {
  const company = (field: object) => add({ name: 'Out', link: 'People', ...field }, 'Companies')
  const out = (field: object) => shown(made(crm, company(field)), 'Companies', 'r_acme', 'Out')
  test('a lookup keeps every value and reads like the field it takes', () => {
    const base = made(crm, company({ kind: 'lookup', field: 'Deal' }))
    expect(shown(base, 'Companies', 'r_acme', 'Out')).toBe('$100.10, $1,200.20')
    expect(valuesOf(base, 'r_acme', 'Companies')?.Out).toEqual([100.1, 1200.2])
    expect(out({ kind: 'lookup', field: 'Stage' })).toBe('Lead, Customer')
    expect(shown(base, 'Companies', 'r_bolt', 'Out')).toBe('')
  })
  test('a condition says which linked records count', () => {
    const filter = { rules: [{ field: 'Stage', test: 'is', value: 'Customer' }] }
    expect(out({ kind: 'lookup', field: 'Name', filter })).toBe('Bob')
    expect(out({ kind: 'rollup', how: 'count', filter })).toBe('1')
    const base = made(crm, company({ kind: 'rollup', how: 'sum', field: 'Deal', filter }))
    expect(shown(base, 'Companies', 'r_acme', 'Out')).toBe('$1,200.20')
    expect(described(base, 'Out', 'Companies')).toMatchObject({
      filter: { rules: [{ field: 'Stage', value: 'Customer' }] },
    })
    // Deleting the field of the condition leaves a rollup that still works and can still be set up.
    const less = made(
      base,
      { edit: 'deleteField', table: 'People', field: 'Stage' },
      change('Out', { how: 'max' }, 'Companies'),
    )
    expect(shown(less, 'Companies', 'r_acme', 'Out')).toBe('$1,200.20')
  })
  test.each([
    ['median', 'Deal', '$650.15'],
    ['range', 'Deal', '$1,100.10'],
    ['unique', 'Stage', '2'],
    ['filled', 'Next call', '1'],
    ['all', 'Deal', 'Yes'],
    ['all', 'Next call', ''],
    ['any', 'Next call', 'Yes'],
    ['joined', 'Name', 'Ada, Bob'],
  ])('%s of %s', (how, field, says) => expect(out({ kind: 'rollup', how, field })).toBe(says))
  test('two lookups at each other end', () => {
    const base = made(
      crm,
      company({ kind: 'lookup', field: 'Name' }),
      add({ name: 'Round', kind: 'lookup', link: 'Company', field: 'Out' }),
      change('Out', { from: 'Round' }, 'Companies'),
    )
    expect(typeof shown(base, 'Companies', 'r_acme', 'Out')).toBe('string')
    expect(() => describeRecords(base, { table: 'Companies' }, 0, 10)).not.toThrow()
  })
})

describe('what every field can have', () => {
  test('a description', () => {
    const base = made(crm, change('Stage', { description: 'How far we are' }))
    expect(described(base, 'Stage')).toMatchObject({ description: 'How far we are' })
    expect(described(made(base, change('Stage', { description: '' })), 'Stage')).not.toHaveProperty('description')
  })
  test('a default, which is used where nothing is said', () => {
    const base = made(
      crm,
      change('Stage', { default: 'Lead' }),
      change('Next call', { default: 'today + 7' }),
      change('Active', { default: true }),
      newRecord('r_dot', { Name: 'Dot' }),
      newRecord('r_eve', { Name: 'Eve', Stage: null }),
    )
    expect(valuesOf(base, 'r_dot')).toMatchObject({ Stage: 'Lead', 'Next call': '2026-01-12', Active: true })
    expect(shown(base, 'People', 'r_eve', 'Stage')).toBe('')
    expect(described(base, 'Stage')).toMatchObject({ default: 'Lead' })
    expect(refusal(attempt(crm, change('Stage', { default: 'Won' })))).toContain('"Lead"')
    // An option that goes takes the default with it.
    expect(described(made(base, change('Stage', { options: ['Customer'] })), 'Stage')).not.toHaveProperty('default')
  })
  test('no two the same, however the second one comes in', () => {
    const base = made(crm, change('Name', { unique: true }))
    expect(refusal(attempt(base, set('r_ada', { Name: ' bob ' })))).toContain('no two may have the same')
    expect(refusal(attempt(base, newRecord('r_x', { Name: 'X' }), newRecord('r_y', { Name: 'x' })))).toContain('no two')
    const swapped = made(base, {
      edit: 'setValues',
      table: 'People',
      records: [
        { id: 'r_ada', values: { Name: 'Bob' } },
        { id: 'r_bob', values: { Name: 'Ada' } },
      ],
    })
    expect(shown(swapped, 'People', 'r_ada', 'Name')).toBe('Bob')
    const gone = attempt(base, set('r_ada', { Name: 'Zed' }))
    if (isRefusal(gone)) throw new Error(gone.message)
    expect(undoOf(made(gone.base, set('r_cy', { Name: 'Ada' })), gone)).toMatchObject({ refused: 'invalid' })
  })
  test('it cannot be turned on over values that repeat, nor go with a default', () => {
    const twice = made(crm, set('r_bob', { Name: 'Ada' }))
    expect(refusal(attempt(twice, change('Name', { unique: true })))).toContain('More than one record has "Ada"')
    expect(refusal(attempt(crm, change('Name', { unique: true, default: 'x' })))).toContain('no two')
    expect(refusal(attempt(crm, change('Stage', { unique: true })))).toContain('Only text')
  })
})

describe('links', () => {
  test('one record only, from both ends, and what is there stays', () => {
    const single = made(crm, change('Company', { single: true }), change('People', { single: true }, 'Companies'))
    expect(refusal(attempt(single, set('r_ada', { Company: ['r_acme', 'r_bolt'] })))).toContain('takes one record')
    // Acme had two people before. It keeps them, can lose one, and gets no third.
    expect(shown(single, 'Companies', 'r_acme', 'People')).toBe('Ada, Bob')
    expect(refusal(attempt(single, set('r_cy', { Company: 'Acme' })))).toContain('takes one record')
    expect(shown(made(single, set('r_bob', { Company: null })), 'Companies', 'r_acme', 'People')).toBe('Ada')
    expect(shown(made(single, set('r_cy', { Company: 'Bolt' })), 'Companies', 'r_bolt', 'People')).toBe('Cy')
  })
  test('the filter of the list is a guide and not a check', () => {
    const base = made(crm, change('Company', { filter: { rules: [{ field: 'Name', test: 'is', value: 'Bolt' }] } }))
    expect(described(base, 'Company')).toMatchObject({ filter: { rules: [{ field: 'Name', value: 'Bolt' }] } })
    expect(refusal(attempt(base, set('r_cy', { Company: 'Acme' })))).toBe('done')
  })
})

describe('changing the kind', () => {
  const settings: Record<string, object> = {
    link: { table: 'Companies' },
    rollup: { link: 'Company', how: 'count' },
    lookup: { link: 'Company' },
    formula: { formula: '{Name}' },
    button: { address: '"https://example.com"' },
    person: { many: true },
  }
  const matched = { pairs: [{ here: 'Name', there: 'Name' }] }
  const change1 = (from: object, to: object, value: unknown) =>
    made(known, add({ name: 'Any', ...from }), set('r_ada', { Any: value }), change('Any', to))
  test.each([
    [{ kind: 'text' }, { kind: 'person', many: true }, 'Ann, Ben', 'Ann, Ben'],
    [{ kind: 'person', many: true }, { kind: 'text' }, 'Ann, Ben', 'Ann, Ben'],
    [{ kind: 'text' }, { kind: 'duration' }, '90m', '1:30'],
    [{ kind: 'duration' }, { kind: 'number' }, '1:30', '5,400'],
    [{ kind: 'number' }, { kind: 'duration' }, 60, '0:01'],
    [{ kind: 'duration' }, { kind: 'text' }, '1:30:05', '1:30:05'],
    [{ kind: 'text' }, { kind: 'barcode', code: 'ean13' }, ' 4006381333931 ', '4006381333931'],
    [{ kind: 'text' }, { kind: 'person' }, 'Nobody', ''],
    [{ kind: 'person' }, { kind: 'choice' }, 'Ann', 'Ann'],
  ])('%o to %o', (from, to, value, says) =>
    expect(shown(change1(from, to, value), 'People', 'r_ada', 'Any')).toBe(says),
  )
  test('works from and to every kind but a link', () => {
    for (const from of kinds)
      for (const to of kinds) {
        if (from === 'link' || to === 'link') continue
        const base = made(
          known,
          add({
            name: 'Any',
            kind: from,
            ...settings[from],
            ...(from === 'lookup' ? { field: 'Name' } : {}),
            ...(from === 'match' ? { ...matched, table: 'Companies', field: 'Name' } : {}),
          }),
          change('Any', {
            kind: to,
            ...settings[to],
            ...(to === 'lookup' ? { from: 'Name' } : {}),
            ...(to === 'match' ? { ...matched, fromTable: 'Companies', from: 'Name' } : {}),
          }),
        )
        expect(fieldNamed(base, 'People', 'Any').kind).toBe(to)
        expect(() => stored(baseShape)(base)).not.toThrow()
        expect(() => read(base)).not.toThrow()
      }
  })
})

test('a form never asks for a person or shows a description', () => {
  const base = made(known, add({ name: 'Owner', kind: 'text', description: 'Secret plan' }), {
    edit: 'addForm',
    table: 'People',
    id: 'm_ask',
    name: 'Ask',
    questions: [{ field: 'Name' }, { field: 'Owner' }],
    open: true,
  })
  expect(JSON.stringify(openForm(base, 'm_ask'))).not.toContain('Secret plan')
  const open = openForm(made(base, change('Owner', { kind: 'person' })), 'm_ask')
  if (isRefusal(open)) throw new Error(open.message)
  expect(asked(open, {}).questions).toHaveLength(1)
  expect(JSON.stringify(open)).not.toContain('u_ben')
})
test('bases, records and changes from before all this still open', () => {
  const old = {
    ...crm,
    tables: Object.fromEntries(
      Object.entries(crm.tables).map(([id, table]) => [
        id,
        {
          ...table,
          records: Object.fromEntries(
            Object.entries(table.records).map(([key, { changed: _c, stamps: _s, ...row }]) => [key, row]),
          ),
        },
      ]),
    ),
  }
  const base = stored(baseShape)(JSON.parse(JSON.stringify(old)))
  const next = made(base, add({ name: 'At', kind: 'changedAt' }), add({ name: 'By', kind: 'changedBy' }))
  expect(shown(next, 'People', 'r_ada', 'At')).toBe('2026-01-05 10:00')
  expect(shown(next, 'People', 'r_ada', 'By')).toBe('Ann')
  const change = readChange({
    id: 'h',
    revision: 1,
    changeId: 'c',
    by: 'u',
    byName: 'U',
    via: 'web',
    session: 's',
    at: '',
    says: '',
    puts: [{ at: 'tables/t_people/records/r_ada/values/f_x', before: null, after: 'x' }],
  })
  expect(undoOf(base, change)).toMatchObject({ refused: 'changed_since' })
})
test('a saved base holds no names of people', () => {
  expect(stored(baseShape)(JSON.parse(JSON.stringify(known)))).not.toHaveProperty('people')
})
test('every edit still has an example', () => {
  for (const one of edits) expect(one.example).toBeDefined()
})
