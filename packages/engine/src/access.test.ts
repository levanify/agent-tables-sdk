import { expect, test } from 'vitest'
import { isLimited } from './access.ts'
import { type Change, idsFrom, type RawEdit, request, undoOf } from './change.ts'
import { describeBase } from './describe.ts'
import { limitedRequest, limitedUndo } from './limited.ts'
import { LocalCopy } from './local-copy.ts'
import { type Base, base as baseShape, emptyBase, recordsOf } from './model.ts'
import { isRefusal, type Role } from './refusal.ts'
import { Sight, seenBy, seenChange, seenInHistory } from './sight.ts'
import { attempt, changeFrom, fieldNamed, made, tableNamed } from './testing.ts'
import { recordChange } from './trail.ts'
import { broughtBack } from './trash.ts'
import { apply } from './tree.ts'

const secret = 'zebra'
const people = {
  u_ann: { id: 'u_ann', name: 'Ann' },
  u_ben: { id: 'u_ben', name: 'Ben' },
  u_cat: { id: 'u_cat', name: 'Cat' },
}
/** Deals with an owner and a secret price, the people at the customers, and a table that only owners see. */
const start: Base = made(
  { ...emptyBase, people },
  {
    edit: 'addTable',
    id: 't_deals',
    name: 'Deals',
    fields: [
      { id: 'f_name', name: 'Name', kind: 'text' },
      { id: 'f_who', name: 'Who', kind: 'person' },
      { id: 'f_stage', name: 'Stage', kind: 'choice', options: ['Lead', 'Won'] },
      { id: 'f_price', name: 'Price', kind: 'number', default: 5 },
      { id: 'f_note', name: 'Note', kind: 'text' },
    ],
  },
  { edit: 'addTable', id: 't_tasks', name: 'Tasks', fields: [{ id: 'f_task', name: 'Name', kind: 'text' }] },
  { edit: 'addTable', id: 't_pay', name: 'Pay', fields: [{ id: 'f_pay', name: 'Name', kind: 'text' }] },
  {
    edit: 'addField',
    table: 'Tasks',
    field: { id: 'f_deal', name: 'Deal', kind: 'link', table: 'Deals' },
  },
  { edit: 'addField', table: 'Tasks', field: { id: 'f_wage', name: 'Wage', kind: 'link', table: 'Pay' } },
  {
    edit: 'addField',
    table: 'Deals',
    field: { id: 'f_twice', name: 'Twice', kind: 'formula', formula: '{Price} * 2' },
  },
  { edit: 'addField', table: 'Deals', field: { id: 'f_four', name: 'Four', kind: 'formula', formula: '{Twice} * 2' } },
  {
    edit: 'addField',
    table: 'Tasks',
    field: { id: 'f_sum', name: 'Sum', kind: 'rollup', link: 'Deal', field: 'Four', how: 'sum' },
  },
  {
    edit: 'addRecords',
    table: 'Deals',
    records: [
      { id: 'r_one', values: { Name: 'One', Who: ['u_ben'], Stage: 'Lead', Price: 10, Note: `${secret} note` } },
      { id: 'r_two', values: { Name: `Two ${secret}`, Who: ['u_cat'], Stage: 'Won', Price: 20 } },
      { id: 'r_three', values: { Name: 'Three', Who: ['u_ben'], Price: 30 } },
    ],
  },
  { edit: 'addRecords', table: 'Pay', records: [{ id: 'r_pay', values: { Name: `${secret} pay` } }] },
  {
    edit: 'addRecords',
    table: 'Tasks',
    records: [
      { id: 'r_call', values: { Name: 'Call', Deal: ['r_one', 'r_two'], Wage: ['r_pay'] } },
      { id: 'r_mail', values: { Name: 'Mail', Deal: ['r_two'] } },
    ],
  },
  { edit: 'addComment', table: 'Deals', record: 'r_one', text: 'Hello' },
  { edit: 'addComment', table: 'Deals', record: 'r_two', text: `${secret} comment` },
)
const rules: RawEdit[] = [
  {
    edit: 'setAccess',
    table: 'Deals',
    records: { below: 'owner', by: ['Who', 'maker'] },
    fields: { Price: { see: 'owner' }, Note: { see: 'owner' }, Stage: { change: 'owner' } },
  },
  { edit: 'setAccess', table: 'Pay', see: 'owner' },
]
const base = made(start, ...rules)
let count = 0
const contextOf = (by = 'u_ben', byName = 'Ben', id = `ben-${count++}`) => ({
  id: idsFrom(id),
  by,
  byName,
  isOwner: false,
  now: '2026-02-01T10:00:00.000Z',
})
const limited = (whole: Base, ...edits: RawEdit[]) =>
  limitedRequest({ whole, seen: seenBy(whole, 'u_ben', 'editor') }, edits, contextOf(), 'editor')
function worked(whole: Base, ...edits: RawEdit[]): Base {
  const done = limited(whole, ...edits)
  if (isRefusal(done)) throw new Error(done.message)
  return done.whole?.base ?? whole
}
const said = (result: object) => (isRefusal(result) ? result.message : 'It was done')
const valuesOf = (one: Base, table: string, record: string) => one.tables[table]?.records[record]?.values ?? {}
const asBen = (whole: Base, role: Role = 'editor') => seenBy(whole, 'u_ben', role)

test('hides a table, records and fields, and whatever is worked out from them', () => {
  const seen = asBen(base)
  expect(Object.keys(seen.tables)).toEqual(['t_deals', 't_tasks'])
  expect(Object.keys(seen.tables['t_deals']?.records ?? {})).toEqual(['r_one', 'r_three'])
  const names = (table: string) => Object.values(tableNamed(seen, table).fields).map(({ name }) => name)
  expect(names('Deals')).toEqual(['Name', 'Who', 'Stage', 'Tasks'])
  expect(names('Tasks')).toEqual(['Name', 'Deal'])
  expect(valuesOf(seen, 't_tasks', 'r_call')).toEqual({ f_task: 'Call', f_deal: ['r_one'] })
  expect(valuesOf(seen, 't_tasks', 'r_mail')).toEqual({ f_task: 'Mail' })
  expect(Object.values(seen.comments).map(({ text }) => text)).toEqual(['Hello'])
  expect(JSON.stringify(seen)).not.toMatch(/zebra|r_two|r_pay|t_pay|f_price|f_note|f_wage/)
})

test('an owner sees everything, and with no rules in the way it is the same base', () => {
  expect(seenBy(base, 'u_ann', 'owner')).toBe(base)
  expect(asBen(start)).toBe(start)
  expect(isLimited(base, 'owner')).toBe(false)
  expect(isLimited(base, 'editor')).toBe(true)
  const forViewers = made(start, { edit: 'setAccess', table: 'Pay', see: 'editor' })
  expect(asBen(forViewers)).toBe(forViewers)
  expect(asBen(forViewers, 'commenter').tables['t_pay']).toBeUndefined()
})

test('leaves out views, forms, widgets, workflows and templates about something hidden, and cleans plain lists', () => {
  const rich = made(
    base,
    { edit: 'addView', table: 'Deals', name: 'By price', kind: 'grid', sorts: [{ field: 'Price', down: true }] },
    { edit: 'addView', table: 'Deals', name: 'Plain', kind: 'grid', hidden: ['Price', 'Who'], widths: { Note: 200 } },
    {
      edit: 'addView',
      table: 'Tasks',
      name: 'Of two',
      kind: 'grid',
      filter: { match: 'all', rules: [{ field: 'Deal', test: 'is', value: 'r_two' }] },
    },
    { edit: 'addForm', table: 'Deals', name: 'Asks price', questions: [{ field: 'Name' }, { field: 'Price' }] },
    { edit: 'addForm', table: 'Tasks', name: 'New task', questions: [{ field: 'Name' }] },
    { edit: 'addTemplate', table: 'Deals', name: 'Cheap', values: { Price: 1 } },
    { edit: 'addTemplate', table: 'Deals', name: 'Fresh', values: { Stage: 'Lead' } },
    { edit: 'addDashboard', name: 'Both', widgets: [] },
  )
  const seen = asBen(rich),
    deals = tableNamed(seen, 'Deals'),
    names = (items: object) => Object.values(items as Record<string, { name: string }>).map(({ name }) => name)
  expect(names(deals.views)).toEqual(['All records', 'Plain'])
  const plain = Object.values(deals.views).find(({ name }) => name === 'Plain')
  expect(plain?.hidden).toEqual(['f_who'])
  expect(plain?.widths).toEqual({})
  expect(names(tableNamed(seen, 'Tasks').views)).toEqual(['All records'])
  expect(names(seen.forms)).toEqual(['New task'])
  expect(names(deals.templates ?? {})).toEqual(['Fresh'])
  expect(JSON.stringify(seen)).not.toMatch(/f_price|f_note|r_two/)
})

test('personal views of others are nobody elses, also not an owners', () => {
  const done = request(
    start,
    [{ edit: 'addView', table: 'Tasks', name: 'Mine', personal: true }],
    contextOf(),
    'editor',
  )
  if (isRefusal(done)) throw new Error(done.message)
  const viewsOf = (person: string, role: Role) =>
    Object.values(seenBy(done.base, person, role).tables['t_tasks']?.views ?? {}).map(({ name }) => name)
  expect(viewsOf('u_ben', 'editor')).toEqual(['All records', 'Mine'])
  expect(viewsOf('u_ann', 'owner')).toEqual(['All records'])
})

test('says in setAccess what is wrong, and lets nobody but an owner do it', () => {
  const set = (rest: object) => attempt(start, { edit: 'setAccess', table: 'Deals', ...rest })
  expect(said(set({ fields: { Name: { see: 'owner' } } }))).toContain('names the records')
  expect(said(set({ records: { below: 'owner', by: ['Stage'] } }))).toContain('does not hold people')
  expect(said(set({ fields: { Nope: { see: 'owner' } } }))).toContain('There is no field "Nope"')
  expect(said(set({ see: 'viewer' }))).toBe('That changes nothing')
  expect(said(request(start, rules, contextOf(), 'editor'))).toContain('needs owner')
  const gone = made(base, {
    edit: 'setAccess',
    table: 'Deals',
    records: null,
    fields: { Price: null, Note: null, Stage: null },
  })
  expect(gone.tables['t_deals']).not.toHaveProperty('access')
})

test('what an agent set it can read, and somebody limited only reads what they cannot change', () => {
  const accessIn = (one: Base) =>
    describeBase(one).tables.map((table) => ('access' in table ? table.access : undefined))
  expect(accessIn(base)).toEqual([
    {
      records: { below: 'owner', by: ['Who', 'maker'] },
      fields: { Price: { see: 'owner' }, Note: { see: 'owner' }, Stage: { change: 'owner' } },
    },
    undefined,
    { see: 'owner' },
  ])
  expect(accessIn(asBen(base))).toEqual([{ fields: { Stage: { change: 'owner' } } }, undefined])
})

test('a limited person adds and changes records, with the defaults of fields they do not see', () => {
  const next = worked(
    base,
    { edit: 'addRecords', table: 'Deals', records: [{ id: 'r_new', values: { Name: 'New' } }] },
    { edit: 'setValues', table: 'Deals', records: [{ id: 'r_one', values: { Name: 'Uno' } }] },
  )
  expect(next.tables['t_deals']?.records['r_new']).toMatchObject({
    number: 4,
    by: 'u_ben',
    values: { f_name: 'New', f_price: 5 },
  })
  expect(valuesOf(next, 't_deals', 'r_one')).toMatchObject({ f_name: 'Uno', f_price: 10, f_note: 'zebra note' })
  expect(recordsOf(next.tables['t_deals'] ?? tableNamed(next, 'Deals')).at(-1)?.id).toBe('r_new')
  expect(Object.keys(asBen(next).tables['t_deals']?.records ?? {})).toContain('r_new')
})

test('refuses a limited person without telling what is hidden', () => {
  const all = [
    limited(base, { edit: 'setValues', table: 'Deals', records: [{ id: 'r_two', values: { Name: 'x' } }] }),
    limited(base, { edit: 'setValues', table: 'Deals', records: [{ id: 'r_one', values: { Price: 1 } }] }),
    limited(base, { edit: 'addRecords', table: 'Pay', records: [{ values: { Name: 'x' } }] }),
    limited(base, { edit: 'addRecords', table: 'Deals', records: [{ id: 'r_two', values: { Name: 'x' } }] }),
    limited(base, { edit: 'setValues', table: 'Tasks', records: [{ id: 'r_mail', values: { Deal: ['r_two'] } }] }),
    limited(base, { edit: 'addComment', table: 'Deals', record: 'r_two', text: 'x' }),
    limited(base, { edit: 'deleteRecords', table: 'Deals', records: ['r_two'] }),
  ]
  for (const one of all) expect(isRefusal(one)).toBe(true)
  // What they wrote themselves comes back, and nothing else.
  const heard = all
    .map(said)
    .join('\n')
    .replaceAll(/(There is no (?:field|table)) "[^"]*"/g, '$1')
  expect(heard).not.toMatch(/zebra|Pay|Price|Note/)
})

test('a limited person does not change locked fields or how the base is built, but has personal views', () => {
  const locked = 'You cannot change Stage'
  const set = (values: object) => ({ edit: 'setValues', table: 'Deals', records: [{ id: 'r_one', values }] })
  expect(said(limited(base, set({ Stage: 'Won' })))).toContain(locked)
  expect(
    said(limited(base, { edit: 'addRecords', table: 'Deals', records: [{ values: { Name: 'x', Stage: 'Won' } }] })),
  ).toContain(locked)
  expect(
    said(
      limited(base, {
        edit: 'upsertRecords',
        table: 'Deals',
        match: ['Name'],
        records: [{ values: { Name: 'One', Stage: 'Won' } }],
      }),
    ),
  ).toContain(locked)
  for (const edit of [
    { edit: 'changeTable', table: 'Tasks', name: 'Jobs' },
    { edit: 'addField', table: 'Tasks', field: { name: 'More', kind: 'text' } },
    { edit: 'addView', table: 'Tasks', name: 'Shared' },
    { edit: 'changeView', table: 'Tasks', view: 'All records', hidden: ['Deal'] },
    { edit: 'deleteTable', table: 'Tasks' },
    { edit: 'setAccess', table: 'Deals', records: null },
  ])
    expect(said(limited(base, edit)), edit.edit).toMatch(/not how|how it is built|needs owner|personal views/)
  const mine = worked(base, { edit: 'addView', id: 'v_mine', table: 'Tasks', name: 'Mine', personal: true })
  expect(mine.tables['t_tasks']?.views['v_mine']?.owner).toBe('u_ben')
  const changed = worked(mine, { edit: 'changeView', table: 'Tasks', view: 'Mine', hidden: ['Deal'] })
  expect(changed.tables['t_tasks']?.views['v_mine']?.hidden).toEqual(['f_deal'])
  expect(said(limited(mine, { edit: 'changeView', table: 'Tasks', view: 'Mine', personal: false }))).toContain('built')
})

test('a copy of a record starts with the default where they may not write', () => {
  const next = worked(base, { edit: 'duplicateRecords', table: 'Deals', records: [{ id: 'r_one', as: 'r_copy' }] })
  expect(valuesOf(next, 't_deals', 'r_copy')).toEqual({ f_name: 'One', f_who: ['u_ben'], f_price: 5 })
})

test('links to records that they do not see survive, from either end', () => {
  const set = (table: string, id: string, values: object) => ({ edit: 'setValues', table, records: [{ id, values }] })
  const held = worked(base, set('Tasks', 'r_call', { Deal: ['r_three'] }))
  expect(valuesOf(held, 't_tasks', 'r_call')['f_deal']).toEqual(['r_two', 'r_three'])
  expect(valuesOf(worked(base, set('Tasks', 'r_call', { Deal: null })), 't_tasks', 'r_call')['f_deal']).toEqual([
    'r_two',
  ])
  const back = worked(base, set('Deals', 'r_three', { Tasks: ['r_mail'] }))
  expect(valuesOf(back, 't_tasks', 'r_mail')['f_deal']).toEqual(['r_two', 'r_three'])
  expect(valuesOf(worked(back, set('Deals', 'r_three', { Tasks: null })), 't_tasks', 'r_mail')['f_deal']).toEqual([
    'r_two',
  ])
})

test('merging keeps what is hidden in either record', () => {
  const tied = made(base, { edit: 'setValues', table: 'Deals', records: [{ id: 'r_one', values: { Price: null } }] })
  const next = worked(tied, { edit: 'mergeRecords', table: 'Deals', keep: 'r_one', records: ['r_three'] })
  expect(next.tables['t_deals']?.records['r_three']).toBeUndefined()
  expect(valuesOf(next, 't_deals', 'r_one')).toMatchObject({ f_price: 30, f_note: 'zebra note' })
})

const changeOf = (puts: Change['puts'], more: Partial<Change> = {}): Change => ({ ...changeFrom(puts), ...more })
test('a change looks to somebody like the difference between what they saw and see', () => {
  const sight = new Sight('u_ben', 'editor')
  const look = (whole: Base, ...edits: RawEdit[]) => {
    const done = attempt(whole, ...edits)
    if (isRefusal(done)) throw new Error(done.message)
    const change = changeOf(done.puts, { by: 'u_ann', byName: 'Ann', says: `Set ${secret}` })
    const [was, is] = [whole, done.base].map((one) => ({ whole: one, seen: sight.of(one) }))
    if (was === undefined || is === undefined) throw new Error('Nothing to compare')
    const seen = seenChange(change, was, is, sight),
      { people: _people, ...after } = is.seen,
      next = apply(was.seen, seen.puts)
    expect(next).toEqual({ ...after, people })
    expect(JSON.stringify(seen)).not.toMatch(/zebra|r_two|f_price|f_note/)
    return seen
  }
  const set = (id: string, values: object) => ({ edit: 'setValues', table: 'Deals', records: [{ id, values }] })
  expect(look(base, set('r_two', { Name: `${secret} 2` }))).toMatchObject({ puts: [], byName: 'Somebody', revision: 1 })
  expect(look(base, set('r_two', { Who: null })).puts).toEqual([])
  // It moves out of reach.
  expect(look(base, set('r_one', { Who: ['u_cat'] })).puts.map(({ after }) => after)).toContain(null)
  expect(
    look(base, {
      edit: 'addRecords',
      table: 'Deals',
      records: [{ id: 'r_x', values: { Name: 'X', Who: ['u_ben'], Price: 9 } }],
    }).puts,
  ).toHaveLength(1)
})

test('undo by a limited person takes back only what is all theirs to see and change', () => {
  const see = (one: Base) => asBen(one),
    undo = (whole: Base, puts: Change['puts']) =>
      limitedUndo({ whole, seen: asBen(whole) }, { puts }, see, 'u_ben', 'editor')
  const done = limited(base, { edit: 'deleteRecords', table: 'Deals', records: ['r_one'] })
  if (isRefusal(done) || done.whole === undefined) throw new Error('It should be deleted')
  const back = undo(done.whole.base, done.whole.puts)
  expect(isRefusal(back) ? back : back.base).toEqual(base)
  const hidden = attempt(base, { edit: 'setValues', table: 'Deals', records: [{ id: 'r_one', values: { Price: 77 } }] })
  if (isRefusal(hidden)) throw new Error(hidden.message)
  expect(said(undo(hidden.base, hidden.puts))).toContain('cannot be undone')
})

test('the history of a record has no hidden fields or links', () => {
  const seen = asBen(base)
  const done = attempt(start, {
    edit: 'setValues',
    table: 'Deals',
    records: [
      { id: 'r_one', values: { Name: 'Uno', Note: `${secret} again` } },
      { id: 'r_two', values: { Name: secret } },
    ],
  })
  if (isRefusal(done)) throw new Error(done.message)
  const change = changeOf(done.puts, { by: 'u_ann', byName: 'Ann', says: secret }),
    shown = recordChange(
      seen,
      tableNamed(seen, 'Deals'),
      'r_one',
      seenInHistory(change, seen, 't_deals', 'r_one', 'u_ben'),
    )
  expect(shown?.fields).toEqual([{ field: 'Name', before: 'One', after: 'Uno' }])
  expect(JSON.stringify(shown)).not.toContain(secret)
})

test('deleting a hidden field forgets its rule and its values, and undo or the trash bring both back', () => {
  const done = attempt(base, { edit: 'deleteField', table: 'Deals', field: 'Note' })
  if (isRefusal(done)) throw new Error(done.message)
  expect(done.base.tables['t_deals']?.access?.fields).toEqual({
    f_price: { see: 'owner' },
    f_stage: { change: 'owner' },
  })
  expect(JSON.stringify(done.base)).not.toContain('zebra note')
  const undone = undoOf(done.base, { puts: done.puts })
  expect(isRefusal(undone) ? undone : undone.base).toEqual(base)
  const back = broughtBack(done.base, [{ place: 'tables/t_deals/fields/f_note', puts: done.puts }])
  if (isRefusal(back)) throw new Error(back.message)
  expect(back.base.tables['t_deals']?.access).toEqual(base.tables['t_deals']?.access)
  expect(valuesOf(back.base, 't_deals', 'r_one')['f_note']).toBe('zebra note')
})

test('without the person field that says whose a record is, nobody gets to see more', () => {
  const next = made(base, { edit: 'deleteField', table: 'Deals', field: 'Who' })
  expect(asBen(next).tables['t_deals']?.records).toEqual({})
  const text = made(base, { edit: 'changeField', table: 'Deals', field: 'Who', kind: 'text' })
  expect(asBen(text).tables['t_deals']?.records).toEqual({})
})

test('a record that an agent makes for a person is theirs', () => {
  const own = made(base, { edit: 'setAccess', table: 'Deals', records: { below: 'owner', by: ['maker'] } })
  const done = limitedRequest(
    { whole: own, seen: asBen(own) },
    [{ edit: 'addRecords', table: 'Deals', records: [{ id: 'r_agent', values: { Name: 'By agent' } }] }],
    contextOf('u_ben', 'Helper for Ben'),
    'editor',
  )
  if (isRefusal(done)) throw new Error(done.message)
  expect(done.whole?.base.tables['t_deals']?.records['r_agent']).toMatchObject({ by: 'Helper for Ben', maker: 'u_ben' })
  expect(Object.keys(asBen(done.whole?.base ?? own).tables['t_deals']?.records ?? {})).toEqual(['r_agent'])
})

test('copies of tables and fields keep the rules', () => {
  const next = made(
    base,
    { edit: 'duplicateField', table: 'Deals', field: 'Note', name: 'Note 2' },
    { edit: 'duplicateTable', table: 'Pay', name: 'Pay 2' },
    { edit: 'duplicateTable', table: 'Deals', name: 'Deals 2' },
  )
  expect(next.tables['t_deals']?.access?.fields?.[fieldNamed(next, 'Deals', 'Note 2').id]).toEqual({ see: 'owner' })
  expect(JSON.stringify(asBen(next))).not.toMatch(/zebra|Pay 2|Note 2/)
})

test('a page keeps edits that wait when it loads the base anew', () => {
  const copy = new LocalCopy(asBen(base), 3, { id: 'u_ben', name: 'Ben' }, 'editor', true)
  const sent = copy.edit('waiting-1', 'Rename', [
    { edit: 'setValues', table: 'Deals', records: [{ id: 'r_one', values: { Name: 'Uno' } }] },
  ])
  expect(isRefusal(sent)).toBe(false)
  expect(
    said(
      copy.edit('waiting-2', 'Stage', [
        { edit: 'setValues', table: 'Deals', records: [{ id: 'r_one', values: { Stage: 'Won' } }] },
      ]),
    ),
  ).toContain('Stage')
  const more = made(base, { edit: 'setAccess', table: 'Pay', see: null })
  copy.anew(asBen(more), 5, 'editor', true)
  expect(copy.revision).toBe(5)
  expect(copy.base.tables['t_pay']).toBeDefined()
  expect(valuesOf(copy.base, 't_deals', 'r_one')['f_name']).toBe('Uno')
  expect(copy.waiting).toHaveLength(1)
})

test('bases from before there were rules still open', () => {
  const { people: _people, ...old } = JSON.parse(JSON.stringify(start)) as Base
  expect(baseShape.parse(old)).toEqual(old)
  expect(Object.values(baseShape.parse(base).tables).map(({ access }) => access)).toEqual(
    Object.values(base.tables).map(({ access }) => access),
  )
})

test('looks again only at what an edit changed', () => {
  const sight = new Sight('u_ben', 'editor'),
    before = sight.of(base),
    next = made(base, {
      edit: 'setValues',
      table: 'Tasks',
      records: [{ id: 'r_mail', values: { Name: 'Mail again' } }],
    }),
    after = sight.of(next)
  expect(after.tables['t_deals']).toBe(before.tables['t_deals'])
  expect(after.tables['t_tasks']?.records['r_call']).toBe(before.tables['t_tasks']?.records['r_call'])
  expect(sight.of(next)).toBe(after)
})
