import { describe, expect, test } from 'vitest'
import { isByAi } from './ai.ts'
import { aiDue } from './ai-due.ts'
import { ann, attempt, changeFrom, crm, fieldNamed, made, tableNamed } from './base.testing.ts'
import { baseFromFile, fileOfBase } from './base-file.ts'
import { idsFrom, type RawEdit, readChange, request, undoOf } from './change.ts'
import { describeBase } from './describe.ts'
import { openForm } from './forms.ts'
import { type Base, base as baseShape, fieldsOf } from './model.ts'
import { isRefusal } from './refusal.ts'
import { stored } from './schema.ts'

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
const why = (result: ReturnType<typeof attempt>): string => (isRefusal(result) ? result.message : 'done')
const summary = { name: 'Summary', kind: 'long', ai: { prompt: 'Sum up {Name}, now {Stage}', when: 'changed' } }
const helped = made(crm, add(summary))
const described = (base: Base, field: string, table = 'People') =>
  describeBase(base)
    .tables.find(({ name }) => name === table)
    ?.fields.find(({ name }) => name === field)
/** The change that the server saves when AI answers. */
function byAi(base: Base, ...edits: readonly RawEdit[]) {
  const context = { id: idsFrom('ai'), now: '2026-01-05T11:00:00.000Z', ...ann, byName: 'AI for Ann', isAi: true }
  const done = request(base, edits, context, 'editor')
  if (isRefusal(done)) throw new Error(done.message)
  return done
}
const written = byAi(helped, set('r_ada', { Summary: 'Ada is a lead' })).base
/** The records of each field that AI should write after these edits. */
function due(base: Base, ...edits: readonly RawEdit[]) {
  const done = attempt(base, ...edits)
  if (isRefusal(done)) throw new Error(done.message)
  return aiDue(base, done.base, done.puts).map(
    ({ table, field, record }) => `${record} ${done.base.tables[table]?.fields[field]?.name}`,
  )
}
const isAis = (base: Base, record: string, field = 'Summary'): boolean => {
  const row = tableNamed(base, 'People').records[record]
  return row !== undefined && isByAi(row, fieldNamed(base, 'People', field).id)
}

describe('setting up', () => {
  test('a prompt is written and read in names, and follows a new name', () => {
    expect(described(helped, 'Summary')).toMatchObject({ ai: summary.ai })
    const renamed = made(helped, change('Stage', { name: 'Phase' }))
    expect(described(renamed, 'Summary')).toMatchObject({ ai: { prompt: 'Sum up {Name}, now {Phase}' } })
    expect(described(made(helped, change('Summary', { ai: null })), 'Summary')).not.toHaveProperty('ai')
  })
  test('it runs by hand unless somebody says otherwise', () => {
    const base = made(crm, add({ name: 'Mood', kind: 'choice', options: ['Good'], ai: { prompt: 'Judge {Name}' } }))
    expect(described(base, 'Mood')).toMatchObject({ ai: { when: 'hand' } })
    expect(due(base, set('r_ada', { Name: 'Ada L' }))).toEqual([])
  })
  test('a prompt says what is wrong with it', () => {
    const ask = (prompt: string, kind = 'text') => why(attempt(crm, add({ name: 'New', kind, ai: { prompt } })))
    expect(ask('Sum up {Nmae}')).toContain('There is no field "Nmae"')
    expect(ask('Say something nice')).toContain('at least one field')
    expect(ask('Rate {Name}', 'rating')).toContain('not a rating field')
    expect(why(attempt(crm, change('Company', { ai: { prompt: 'Pick {Name}' } })))).toContain('not a link field')
    expect(ask('Answer like {"a": 1} about {Name}')).toBe('done')
  })
  test('the field stays usable when what it reads is deleted', () => {
    const without = made(helped, { edit: 'deleteField', table: 'People', field: 'Stage' })
    expect(made(without, change('Summary', { name: 'Notes', description: 'Mine' }))).toBeDefined()
    expect(why(attempt(without, change('Summary', { ai: { prompt: 'Sum up {Stage}' } })))).toContain('no field "Stage"')
  })
  test('another kind keeps the prompt if it can', () => {
    expect(described(made(helped, change('Summary', { kind: 'text' })), 'Summary')).toMatchObject({ ai: summary.ai })
    expect(described(made(helped, change('Summary', { kind: 'email' })), 'Summary')).not.toHaveProperty('ai')
  })
})

describe('circles', () => {
  const score = { name: 'Score', kind: 'number', ai: { prompt: 'Rate {Summary}', when: 'changed' } }
  test('a field that would be written from itself is refused, however long the way', () => {
    expect(why(attempt(helped, change('Summary', { ai: { prompt: 'Improve {Summary}' } })))).toContain('from Summary')
    const both = made(helped, add(score))
    expect(why(attempt(both, change('Summary', { ai: { prompt: 'Sum up {Score}' } })))).toContain('by way of Score')
    const doubled = made(both, add({ name: 'Double', kind: 'formula', formula: '{Score} * 2' }))
    expect(why(attempt(doubled, change('Summary', { ai: { prompt: 'Sum up {Double}' } })))).toContain('Double')
    // The same circle, closed by the formula.
    const other = made(both, add({ name: 'Two', kind: 'formula', formula: '2' }), {
      ...change('Summary', { ai: { prompt: 'Sum up {Two}' } }),
    })
    expect(why(attempt(other, change('Two', { formula: '{Score} * 2' })))).toContain('from itself')
  })
  test('a circle by way of another table is refused too', () => {
    const all = made(
      helped,
      add({ name: 'People in short', kind: 'rollup', link: 'People', field: 'Summary', how: 'joined' }, 'Companies'),
      add({ name: 'Report', kind: 'long', ai: { prompt: 'Report on {People in short}' } }, 'Companies'),
      add({ name: 'Company report', kind: 'lookup', link: 'Company', field: 'Report' }),
    )
    const closed = attempt(all, change('Summary', { ai: { prompt: 'Sum up {Company report}' } }))
    expect(why(closed)).toContain('from itself')
  })
  test('a circle by way of records with equal values is refused too', () => {
    const pairs = [{ here: 'Name', there: 'Name' }],
      all = made(helped, add({ name: 'Same name', kind: 'match', table: 'People', pairs, field: 'Summary' }))
    expect(why(attempt(all, change('Summary', { ai: { prompt: 'Sum up {Same name}' } })))).toContain('from itself')
  })
})

describe('what is due', () => {
  test('a change of a field that the prompt reads', () => {
    expect(due(helped, set('r_ada', { Stage: 'Customer' }))).toEqual(['r_ada Summary'])
    expect(due(helped, set('r_ada', { Deal: 5 }))).toEqual([])
    expect(
      due(helped, { edit: 'addRecords', table: 'People', records: [{ id: 'r_dee', values: { Name: 'Dee' } }] }),
    ).toEqual(['r_dee Summary'])
    expect(due(helped, { edit: 'addRecords', table: 'People', records: [{ id: 'r_dee', values: {} }] })).toEqual([])
  })
  test('records that come in the same change as their table', () => {
    const fields = [
      { name: 'Text', kind: 'long' },
      { name: 'Short', kind: 'text', ai: { prompt: 'Shorten {Text}', when: 'changed' } },
    ]
    const table: RawEdit = { edit: 'addTable', name: 'Notes', fields }
    const records = [
      { id: 'r_one', values: { Text: 'Long' } },
      { id: 'r_two', values: {} },
    ]
    expect(due(crm, table, { edit: 'addRecords', table: 'Notes', records })).toEqual(['r_one Short'])
  })
  test('what AI wrote is written again, and what a person wrote stays', () => {
    expect(isAis(written, 'r_ada')).toBe(true)
    expect(due(written, set('r_ada', { Stage: 'Customer' }))).toEqual(['r_ada Summary'])
    const mine = made(written, set('r_ada', { Summary: 'Ada, my own words' }))
    expect(isAis(mine, 'r_ada')).toBe(false)
    expect(due(mine, set('r_ada', { Stage: 'Customer' }))).toEqual([])
    // A blank one is open to AI again.
    expect(due(made(mine, set('r_ada', { Summary: null })), set('r_ada', { Stage: 'Customer' }))).toHaveLength(1)
  })
  test('the writing of AI does not set off its own field, but the next one', () => {
    const chain = made(
      helped,
      add({ name: 'Short', kind: 'text', ai: { prompt: 'Shorten {Summary}', when: 'changed' } }),
    )
    const { base, puts } = byAi(chain, set('r_ada', { Summary: 'Ada is a lead' }))
    expect(aiDue(chain, base, puts).map(({ field }) => base.tables.t_people?.fields[field]?.name)).toEqual(['Short'])
  })
  test('changes in linked records count, for those that link to them', () => {
    const base = made(
      crm,
      add({ name: 'Town', kind: 'text' }, 'Companies'),
      add({ name: 'Town', kind: 'lookup', link: 'Company', field: 'Town' }),
      add({ name: 'Loud town', kind: 'formula', formula: 'UPPER({Town})' }),
      add({ name: 'Letter', kind: 'long', ai: { prompt: 'Write to {Loud town}', when: 'changed' } }),
      add({ name: 'Intro', kind: 'long', ai: { prompt: 'Introduce {Company}', when: 'changed' } }),
    )
    expect(due(base, set('r_acme', { Town: 'Oslo' }, 'Companies')).sort()).toEqual(['r_ada Letter', 'r_bob Letter'])
    expect(due(base, set('r_acme', { Name: 'Acme Inc' }, 'Companies')).sort()).toEqual(['r_ada Intro', 'r_bob Intro'])
    expect(due(base, set('r_bolt', { People: ['r_ada'] }, 'Companies'))).toContain('r_ada Intro')
    expect(due(base, { edit: 'deleteRecords', table: 'Companies', records: ['r_acme'] })).toContain('r_bob Intro')
  })
  test('changes in records with equal values count too', () => {
    const pairs = [{ here: 'Town', there: 'Name' }]
    const base = made(
      crm,
      add({ name: 'Slogan', kind: 'text' }, 'Companies'),
      add({ name: 'Town', kind: 'text' }),
      add({ name: 'Found', kind: 'match', table: 'Companies', pairs, field: 'Slogan' }),
      set('r_ada', { Town: 'Acme' }),
      add({ name: 'Letter', kind: 'long', ai: { prompt: 'Write about {Found}', when: 'changed' } }),
    )
    expect(due(base, set('r_acme', { Slogan: 'Hello' }, 'Companies'))).toEqual(['r_ada Letter'])
    const said = made(base, set('r_acme', { Slogan: 'Hello' }, 'Companies'))
    expect(due(said, set('r_bob', { Town: 'Acme' }))).toEqual(['r_bob Letter'])
    expect(due(said, set('r_acme', { Name: 'Other' }, 'Companies'))).toEqual(['r_ada Letter'])
    // In its own table, one change can concern both sides.
    const same = made(
      crm,
      add({ name: 'Town', kind: 'text' }),
      add({
        name: 'Count',
        kind: 'match',
        table: 'People',
        pairs: [{ here: 'Town', there: 'Town' }],
        how: 'count',
        field: 'Name',
      }),
      set('r_ada', { Town: 'Oslo' }),
      add({ name: 'Letter', kind: 'long', ai: { prompt: 'There are {Count}', when: 'changed' } }),
    )
    expect(due(same, set('r_bob', { Town: 'Oslo' })).sort()).toEqual(['r_ada Letter', 'r_bob Letter'])
  })
  test('a new name of an option or another look of a field is no change', () => {
    expect(due(written, change('Stage', { options: ['Lead', 'Client', 'Lost'] }))).toEqual([])
  })
})

describe('copies, undo and old bases', () => {
  test('undo puts back what was there, and who wrote it', () => {
    const again = byAi(written, set('r_ada', { Summary: 'Newer' })),
      back = undoOf(again.base, changeFrom(again.puts))
    expect(!isRefusal(back) && isAis(back.base, 'r_ada')).toBe(true)
    // Two AI fields of one record do not stand in each other's way.
    const two = made(helped, add({ name: 'Short', kind: 'text', ai: { prompt: 'Shorten {Name}' } })),
      first = byAi(two, set('r_ada', { Summary: 'One' })),
      second = byAi(first.base, set('r_ada', { Short: 'Two' }))
    expect(isRefusal(undoOf(second.base, changeFrom(first.puts)))).toBe(false)
  })
  test('copies know which values came from AI', () => {
    const copied = made(
      written,
      { edit: 'duplicateRecords', table: 'People', records: [{ id: 'r_ada', as: 'r_ada2' }] },
      { edit: 'duplicateField', table: 'People', field: 'Summary', name: 'Second' },
    )
    expect([isAis(copied, 'r_ada2'), isAis(copied, 'r_ada', 'Second')]).toEqual([true, true])
    const table = made(written, { edit: 'duplicateTable', table: 'People', name: 'Friends' })
    expect(described(table, 'Summary', 'Friends')).toMatchObject({ ai: summary.ai })
  })
  test('a base from a file has its prompts, and runs nothing by itself', () => {
    const back = baseFromFile(JSON.parse(JSON.stringify(fileOfBase('CRM', written))), 'u_ben')
    if (isRefusal(back)) throw new Error(back.message)
    expect(described(back.base, 'Summary')).toMatchObject({ ai: { ...summary.ai, when: 'hand' } })
  })
  test('people outside do not see the prompt', () => {
    const base = made(helped, {
      edit: 'addForm',
      id: 'm_ask',
      table: 'People',
      name: 'Ask',
      questions: [{ field: 'Summary' }],
      open: true,
    })
    expect(fieldsOf(tableNamed(base, 'People')).some(({ name }) => name === 'Summary')).toBe(true)
    expect(JSON.stringify(openForm(base, 'm_ask'))).not.toContain('Sum up')
  })
  test('bases and changes from before AI fields still open', () => {
    expect(stored(baseShape)(JSON.parse(JSON.stringify(crm)))).toEqual(crm)
    expect(stored(baseShape)(JSON.parse(JSON.stringify(written)))).toEqual(written)
    expect(readChange(JSON.parse(JSON.stringify({ ...changeFrom([]), via: 'ai' }))).via).toBe('ai')
  })
})
