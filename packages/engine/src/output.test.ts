import { expect, test } from 'vitest'
import { ann, attempt, fieldNamed, made, tableNamed, worked } from './base.testing.ts'
import { baseFromFile, fileOfBase } from './base-file.ts'
import { baselinesFor } from './baselines.ts'
import { idsFrom, type RawEdit, request, undoOf } from './change.ts'
import { describeBase, describeRecords } from './describe.ts'
import { type Base, emptyBase, base as shape } from './model.ts'
import { isRefusal } from './refusal.ts'
import { stored } from './schema.ts'

/** The 5th of January 2026 is a Monday. */
const project = made(
  emptyBase,
  {
    edit: 'addTable',
    id: 't_tasks',
    name: 'Tasks',
    fields: [
      { name: 'Name', kind: 'text' },
      { name: 'Starts', kind: 'date' },
      { name: 'Ends', kind: 'date' },
      { name: 'Team', kind: 'text' },
    ],
  },
  { edit: 'addField', table: 'Tasks', field: { name: 'Waits for', kind: 'link', table: 'Tasks' } },
  { edit: 'addView', table: 'Tasks', name: 'Plan', kind: 'gantt' },
  {
    edit: 'addRecords',
    table: 'Tasks',
    records: [
      { id: 'r_plan', values: { Name: 'Plan', Starts: '2026-01-05', Ends: '2026-01-09' } },
      { id: 'r_build', values: { Name: 'Build', Starts: '2026-01-12', Ends: '2026-01-16' } },
      { id: 'r_paint', values: { Name: 'Paint', Starts: '2026-01-21', Ends: '2026-01-22' } },
      { id: 'r_open', values: { Name: 'Open', Starts: '2026-01-22' } },
      { id: 'r_idea', values: { Name: 'Idea' } },
      { id: 'r_other', values: { Name: 'Other', Starts: '2026-01-05', Ends: '2026-01-06' } },
    ],
  },
  {
    edit: 'setValues',
    table: 'Tasks',
    records: [
      { id: 'r_build', values: { 'Waits for': ['r_plan'] } },
      { id: 'r_paint', values: { 'Waits for': ['r_build'] } },
      { id: 'r_open', values: { 'Waits for': ['r_paint'] } },
      { id: 'r_idea', values: { 'Waits for': ['r_plan'] } },
    ],
  },
)
const dates = (base: Base) => {
  const table = tableNamed(base, 'Tasks'),
    [start, end] = ['Starts', 'Ends'].map((name) => fieldNamed(base, 'Tasks', name).id)
  return Object.fromEntries(
    Object.values(table.records).map(({ id, values }) => [
      id.slice(2),
      [values[start ?? ''], values[end ?? '']]
        .filter((day) => day !== undefined)
        .map((day) => String(day).replace('2026-', ''))
        .join(' '),
    ]),
  )
}
const move = (record: object, more: object = {}): RawEdit => ({
  edit: 'moveInTime',
  table: 'Tasks',
  view: 'Plan',
  records: [record],
  ...more,
})
const setView = (settings: object): RawEdit => ({ edit: 'changeView', table: 'Tasks', view: 'Plan', ...settings })
const said = (value: unknown): string => (isRefusal(value) ? value.message : 'not refused')
const planView = (base: Base) => describeBase(base).tables[0]?.views.find(({ name }) => name === 'Plan')

test('without a setting only the record itself moves', () => {
  expect(dates(made(project, move({ id: 'r_plan', days: 3 })))).toEqual({
    ...dates(project),
    plan: '01-08 01-12',
  })
})
test('overlap moves what follows, through others, only as far as needed', () => {
  // Build has to give way by 4 days. That still leaves room before Paint.
  expect(dates(made(project, move({ id: 'r_plan', days: 4 }, { push: 'overlap' })))).toEqual({
    ...dates(project),
    plan: '01-09 01-13',
    build: '01-14 01-18',
  })
  expect(dates(made(project, move({ id: 'r_plan', days: 7 }, { push: 'overlap' })))).toMatchObject({
    plan: '01-12 01-16',
    build: '01-17 01-21',
    paint: '01-22 01-23',
    // A milestone may stand on the day that the one before it ends.
    open: '01-23',
    idea: '',
    other: '01-05 01-06',
  })
})
test('a record that gets longer pushes too, and one that moves earlier pulls nothing with overlap', () => {
  expect(dates(made(project, move({ id: 'r_plan', end: '2026-01-14' }, { push: 'overlap' })))).toMatchObject({
    plan: '01-05 01-14',
    build: '01-15 01-19',
    paint: '01-21 01-22',
  })
  expect(dates(made(project, move({ id: 'r_plan', days: -2 }, { push: 'overlap' })))).toMatchObject({
    plan: '01-03 01-07',
    build: '01-12 01-16',
  })
})
test('keep moves all that follow by as much, both ways, unless another record holds one back', () => {
  expect(dates(made(project, move({ id: 'r_plan', days: 2 }, { push: 'keep' })))).toMatchObject({
    plan: '01-07 01-11',
    build: '01-14 01-18',
    paint: '01-23 01-24',
    open: '01-24',
  })
  expect(dates(made(project, move({ id: 'r_plan', days: -2 }, { push: 'keep' })))).toMatchObject({
    build: '01-10 01-14',
    open: '01-20',
  })
  const held = made(project, {
    edit: 'setValues',
    table: 'Tasks',
    records: [{ id: 'r_build', values: { 'Waits for': ['r_plan', 'r_other'] } }],
  })
  expect(dates(made(held, move({ id: 'r_plan', days: -2 }, { push: 'keep' })))).toMatchObject({ build: '01-12 01-16' })
})
test('the view decides by itself, skips weekends, and one undo takes all of it back', () => {
  const base = made(project, setView({ push: 'overlap', workdays: true })),
    done = attempt(base, move({ id: 'r_plan', days: 1 }))
  if (isRefusal(done)) throw new Error(done.message)
  // Plan now ends on Monday the 12th, so Build runs from Tuesday to the Monday after.
  expect(dates(done.base)).toMatchObject({ plan: '01-06 01-12', build: '01-13 01-19', paint: '01-21 01-22' })
  const back = undoOf(done.base, done)
  if (isRefusal(back)) throw new Error(back.message)
  expect(dates(back.base)).toEqual(dates(base))
  expect(dates(made(base, move({ id: 'r_plan', days: 1 }, { push: 'never' })))).toMatchObject({ build: '01-12 01-16' })
})
test('hours count where the dates have them', () => {
  const timed = made(
    project,
    { edit: 'changeField', table: 'Tasks', field: 'Starts', time: true },
    { edit: 'changeField', table: 'Tasks', field: 'Ends', time: true },
    {
      edit: 'setValues',
      table: 'Tasks',
      records: [
        { id: 'r_plan', values: { Starts: '2026-01-05T09:00', Ends: '2026-01-05T10:00' } },
        { id: 'r_build', values: { Starts: '2026-01-05T10:00', Ends: '2026-01-05T11:30' } },
      ],
    },
  )
  expect(dates(made(timed, move({ id: 'r_plan', end: '2026-01-05T10:45' }, { push: 'overlap' })))).toMatchObject({
    plan: '01-05T09:00 01-05T10:45',
    build: '01-05T10:45 01-05T12:15',
  })
})
test('records in a circle are named, and nothing moves', () => {
  const ring = made(project, {
    edit: 'setValues',
    table: 'Tasks',
    records: [{ id: 'r_build', values: { 'Waits for': ['r_plan', 'r_paint'] } }],
  })
  const no = said(attempt(ring, move({ id: 'r_plan', days: 1 }, { push: 'overlap' })))
  expect(no).toContain('"Build"')
  expect(no).toContain('"Paint"')
  expect(no).toContain('wait for each other')
  expect(no).not.toContain('"Plan"')
  // A circle that is not in the way stops nothing.
  expect(dates(made(ring, move({ id: 'r_other', days: 1 }, { push: 'overlap' })))).toMatchObject({
    other: '01-06 01-07',
  })
})
test('what cannot be moved is refused with the reason', () => {
  expect(said(attempt(project, move({ id: 'r_idea', days: 1 })))).toContain('Idea has no dates')
  expect(said(attempt(project, move({ id: 'r_plan', days: 1, end: '2026-02-01' })))).toContain('not both')
  expect(said(attempt(project, move({ id: 'r_plan', end: '2026-01-01' })))).toContain('would end before it starts')
  expect(said(attempt(project, move({ id: 'r_gone', days: 1 })))).toContain('no record r_gone')
  expect(said(attempt(project, { ...move({ id: 'r_plan', days: 1 }), view: 'Nope' }))).toContain('Nope')
  const viewer = request(
    project,
    [move({ id: 'r_plan', days: 1 })],
    { id: idsFrom('viewer'), now: '2026-01-05T10:00:00.000Z', ...ann },
    'viewer',
  )
  expect(isRefusal(viewer)).toBe(true)
})
test('a long chain moves quickly', () => {
  const count = 5_000,
    steps = Array.from({ length: count }, (_, index) => `r_n${index}`),
    many = made(
      project,
      {
        edit: 'addRecords',
        table: 'Tasks',
        records: steps.map((id) => ({ id, values: { Name: id, Starts: '2026-03-02', Ends: '2026-03-02' } })),
      },
      {
        edit: 'setValues',
        table: 'Tasks',
        records: steps.slice(1).map((id, index) => ({ id, values: { 'Waits for': [`r_n${index}`] } })),
      },
    ),
    before = worked(),
    after = dates(made(many, move({ id: 'r_n0', days: 0 }, { push: 'overlap' })))
  expect(after.n1).toBe('03-03 03-03')
  expect(after.n30).toBe('04-01 04-01')
  expect(worked() - before).toBeLessThan(5_000)
})

test('an agent reads the settings of a gantt, and other views refuse them', () => {
  const base = made(project, setView({ push: 'keep', critical: true }))
  expect(planView(base)).toMatchObject({ push: 'keep', critical: true })
  expect(planView(project)).not.toHaveProperty('push')
  // Another change keeps them.
  expect(planView(made(base, setView({ scale: 'week' })))).toMatchObject({ push: 'keep', critical: true })
  expect(said(attempt(base, { edit: 'addView', table: 'Tasks', name: 'All', kind: 'grid', push: 'keep' }))).toContain(
    'gantt',
  )
})
test('a plan is remembered under a name, and says how many days each record slipped', () => {
  const base = made(
    project,
    { edit: 'addBaseline', table: 'Tasks', view: 'Plan', name: 'January' },
    setView({ baseline: 'January' }),
    move({ id: 'r_plan', days: 7 }, { push: 'overlap' }),
    { edit: 'addRecords', table: 'Tasks', records: [{ id: 'r_new', values: { Name: 'New', Starts: '2026-02-01' } }] },
  )
  expect(describeBase(base).tables[0]).toMatchObject({
    baselines: [{ name: 'January', start: 'Starts', end: 'Ends', records: 5 }],
  })
  expect(planView(base)).toMatchObject({ baseline: 'January' })
  const read = describeRecords(base, { table: 'Tasks', view: 'Plan' }, 0, 100)
  if (isRefusal(read)) throw new Error(read.message)
  const slipped = Object.fromEntries(read.records.map((one) => [one.id, 'slipped' in one ? one.slipped : undefined]))
  expect(slipped).toMatchObject({ r_plan: 7, r_build: 5, r_paint: 1, r_other: 0 })
  const tasks = tableNamed(base, 'Tasks'),
    [start, end] = ['Starts', 'Ends'].map((name) => fieldNamed(base, 'Tasks', name).id)
  if (start === undefined || end === undefined) throw new Error('The dates are missing')
  // Another view can show it only when it has the same dates.
  expect(baselinesFor(tasks, { start, end }).map(({ name }) => name)).toEqual(['January'])
  expect(baselinesFor(tasks, { start: end, end: start })).toEqual([])
  expect(slipped.r_new).toBeUndefined()
  // The records themselves know nothing of it.
  expect(JSON.stringify(tableNamed(base, 'Tasks').records)).not.toContain('b_')
})
test('a saved plan survives a file, a copy of the table and an undo, and what it points at may go', () => {
  const base = made(
    project,
    { edit: 'addBaseline', table: 'Tasks', view: 'Plan', name: 'January' },
    setView({ baseline: 'January' }),
  )
  expect(said(attempt(base, { edit: 'addBaseline', table: 'Tasks', view: 'Plan', name: 'january' }))).toContain(
    'already is a saved plan',
  )
  const file = baseFromFile(JSON.parse(JSON.stringify(fileOfBase('Work', base))), 'u_ann')
  if (isRefusal(file)) throw new Error(file.message)
  expect(planView(file.base)).toMatchObject({ baseline: 'January' })

  const copied = made(base, { edit: 'duplicateTable', table: 'Tasks', name: 'Copy', records: true }),
    copy = tableNamed(copied, 'Copy'),
    [plan] = Object.values(copy.baselines ?? {})
  expect(Object.keys(plan?.days ?? {})).toHaveLength(5)
  for (const id of Object.keys(plan?.days ?? {})) expect(copy.records[id]).toBeDefined()
  const empty = tableNamed(
    made(base, { edit: 'duplicateTable', table: 'Tasks', name: 'Empty', records: false }),
    'Empty',
  )
  expect(empty.baselines).toBeUndefined()

  const gone = made(base, { edit: 'deleteBaseline', table: 'Tasks', baseline: 'January' })
  expect(planView(gone)).not.toHaveProperty('baseline')
  expect(describeBase(gone).tables[0]).not.toHaveProperty('baselines')
  made(gone, setView({ scale: 'week' }))
  const without = made(base, { edit: 'deleteField', table: 'Tasks', field: 'Ends' })
  expect(planView(without)).not.toHaveProperty('baseline')
  expect(stored(shape)(JSON.parse(JSON.stringify(without)))).toEqual(without)
  made(without, setView({ scale: 'week' }), { edit: 'deleteRecords', table: 'Tasks', records: ['r_plan'] })
})
test('a base saved before saved plans still opens, and keeps nothing new', () => {
  const old = JSON.parse(JSON.stringify(project)),
    read = stored(shape)(old)
  expect(read).toEqual(old)
  expect(JSON.stringify(read)).not.toMatch(/baselines|"push"|"critical"/)
})
