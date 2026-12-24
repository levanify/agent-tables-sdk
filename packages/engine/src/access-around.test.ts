import { expect, test } from 'vitest'
import { idsFrom, type RawEdit } from './change.ts'
import { describeBase } from './describe.ts'
import { limitedRequest, pushesOthers } from './limited.ts'
import { type Base, emptyBase } from './model.ts'
import { isRefusal } from './refusal.ts'
import { seenBy } from './sight.ts'
import { made, tableNamed } from './testing.ts'

const people = { u_ann: { id: 'u_ann', name: 'Ann' }, u_ben: { id: 'u_ben', name: 'Ben' } }
const text = (name: string, id = `f_${name.toLowerCase()}`) => ({ id, name, kind: 'text' })
const add = (table: string, field: object): RawEdit => ({ edit: 'addField', table, field })
/** Jobs that wait for each other. Ben sees his own, and neither what they cost nor the table of rates. */
const start = made(
  { ...emptyBase, people },
  { edit: 'addTable', id: 't_rates', name: 'Rates', fields: [text('Rate'), text('Cost'), text('City', 'f_town')] },
  {
    edit: 'addTable',
    id: 't_jobs',
    name: 'Jobs',
    fields: [
      text('Name'),
      { id: 'f_who', name: 'Who', kind: 'person' },
      { id: 'f_starts', name: 'Starts', kind: 'date' },
      { id: 'f_ends', name: 'Ends', kind: 'date' },
      { id: 'f_stage', name: 'Stage', kind: 'choice', options: ['New', 'Done'] },
      text('City'),
      text('Price'),
    ],
  },
  add('Jobs', { id: 'f_waits', name: 'Waits for', kind: 'link', table: 'Jobs' }),
  {
    edit: 'addRecords',
    table: 'Jobs',
    records: [
      { id: 'r_dig', values: { Name: 'Dig', Who: ['u_ben'], Starts: '2026-01-05', Ends: '2026-01-06', Price: '7' } },
      { id: 'r_pour', values: { Name: 'Pour', Who: ['u_ann'], Starts: '2026-01-07', Ends: '2026-01-08' } },
      { id: 'r_wall', values: { Name: 'Wall', Who: ['u_ben'], Starts: '2026-01-07', Ends: '2026-01-09' } },
    ],
  },
  {
    edit: 'setValues',
    table: 'Jobs',
    records: ['r_pour', 'r_wall'].map((id) => ({ id, values: { 'Waits for': ['r_dig'] } })),
  },
  { edit: 'addView', id: 'v_plan', table: 'Jobs', name: 'Plan', kind: 'gantt', start: 'Starts', end: 'Ends' },
  { edit: 'changeView', table: 'Jobs', view: 'Plan', after: 'Waits for', push: 'overlap' },
)
const rules: RawEdit[] = [
  { edit: 'setAccess', table: 'Rates', see: 'owner' },
  {
    edit: 'setAccess',
    table: 'Jobs',
    records: { below: 'owner', by: ['Who'] },
    fields: { Price: { see: 'owner' } },
  },
]
const seenOf = (whole: Base): Base => seenBy(whole, 'u_ben', 'editor')
const namesIn = (base: Base, table: string) => Object.values(tableNamed(base, table).fields).map(({ name }) => name)
let count = 0
function work(whole: Base, edits: readonly RawEdit[]) {
  const context = {
    id: idsFrom(`ben-${count++}`),
    by: 'u_ben',
    byName: 'Ben',
    isOwner: false,
    now: '2026-02-01T10:00:00.000Z',
  }
  return limitedRequest({ whole, seen: seenOf(whole) }, edits, context, 'editor')
}
const saidOf = (whole: Base, ...edits: readonly RawEdit[]): string => {
  const done = work(whole, edits)
  return isRefusal(done) ? done.message : 'It was done'
}

test('a field that AI writes is hidden with anything that its prompt reads, also through links', () => {
  const ai = (name: string, prompt: string) => ({ ...text(name), ai: { prompt, when: 'hand' } }),
    whole = made(
      start,
      add('Jobs', ai('Sum', 'Sum up {Name}')),
      add('Jobs', ai('Quote', 'A quote for {Name} at {Price}')),
      add('Jobs', ai('Again', 'Say {Quote} otherwise')),
      add('Jobs', ai('Before', 'What comes before, from {Waits for}')),
      ...rules,
    ),
    seen = seenOf(whole)
  // What it waits for can be a job that he does not see.
  expect(namesIn(seen, 'Jobs')).toEqual([
    'Name',
    'Who',
    'Starts',
    'Ends',
    'Stage',
    'City',
    'Waits for',
    'Waits for (back)',
    'Sum',
  ])
  expect(JSON.stringify(describeBase(seen))).not.toMatch(/Quote|Price|Rates/)
  // Without a rule about the price it is there again.
  const open = made(whole, {
    edit: 'setAccess',
    table: 'Jobs',
    records: null,
    fields: { Price: { see: 'viewer' } },
  })
  expect(namesIn(seenOf(open), 'Jobs')).toContain('Before')
  expect(namesIn(seenOf(open), 'Jobs')).toContain('Again')
})

test('a matching lookup is hidden with its table, its pairs, its field and its filter', () => {
  const match = (name: string, more: object) => ({
    ...{ id: `f_${name.toLowerCase()}`, name, kind: 'match', table: 'Notes' },
    ...{ pairs: [{ here: 'City', there: 'Place' }], field: 'Word' },
    ...more,
  })
  const whole = made(
    start,
    { edit: 'addTable', id: 't_notes', name: 'Notes', fields: [text('Word'), text('Place'), text('Fee')] },
    add('Jobs', match('Plain', {})),
    add('Jobs', match('ByFee', { pairs: [{ here: 'City', there: 'Fee' }] })),
    add('Jobs', match('ByPrice', { pairs: [{ here: 'Price', there: 'Place' }] })),
    add('Jobs', match('TheFee', { field: 'Fee' })),
    add('Jobs', match('Filtered', { filter: { rules: [{ field: 'Fee', test: 'filled' }] } })),
    add('Jobs', match('Rate', { table: 'Rates', pairs: [{ here: 'City', there: 'City' }], field: 'Cost' })),
    add('Jobs', { id: 'f_loud', name: 'Loud', kind: 'formula', formula: 'UPPER({Rate})' }),
    ...rules,
    { edit: 'setAccess', table: 'Notes', fields: { Fee: { see: 'owner' } } },
  )
  const shown = ['Name', 'Who', 'Starts', 'Ends', 'Stage', 'City', 'Waits for', 'Waits for (back)', 'Plain']
  expect(namesIn(seenOf(whole), 'Jobs')).toEqual(shown)
  // It finds only what he sees, but a table with hidden records would still tell of them.
  const hidden = made(whole, { edit: 'setAccess', table: 'Notes', see: 'owner' })
  expect(namesIn(seenOf(hidden), 'Jobs')).toEqual(shown.slice(0, -1))
})

test('plans are remembered for the records that somebody sees, and views lose what is hidden', () => {
  const whole = made(
    start,
    { edit: 'addBaseline', table: 'Jobs', view: 'Plan', name: 'January' },
    { edit: 'changeView', table: 'Jobs', view: 'Plan', baseline: 'January' },
    ...rules,
  )
  const [baseline] = Object.values(tableNamed(seenOf(whole), 'Jobs').baselines ?? {})
  expect(Object.keys(baseline?.days ?? {}).toSorted()).toEqual(['r_dig', 'r_wall'])
  expect(tableNamed(seenOf(whole), 'Jobs').views['v_plan']).toMatchObject({ baseline: baseline?.id, push: 'overlap' })
  expect(JSON.stringify(seenOf(whole))).not.toMatch(/r_pour/)
  // A plan by a date that is hidden is gone, and so is the view that shows it.
  const late = made(whole, { edit: 'setAccess', table: 'Jobs', fields: { Ends: { see: 'owner' } } }),
    seen = tableNamed(seenOf(late), 'Jobs')
  expect(Object.values(seen.baselines ?? {})).toEqual([])
  expect(seen.views['v_plan']).toBeUndefined()
  // The same without the field that says what waits for what.
  const loose = seenOf(made(whole, { edit: 'setAccess', table: 'Jobs', fields: { 'Waits for': { see: 'owner' } } }))
  expect(tableNamed(loose, 'Jobs').views['v_plan']).toBeUndefined()
  expect(JSON.stringify(loose)).not.toMatch(/f_waits/)
})

test('moving in time takes along only what somebody sees, and the note about it is always the same', () => {
  const whole = made(start, ...rules),
    move: RawEdit = { edit: 'moveInTime', table: 'Jobs', view: 'Plan', records: [{ id: 'r_dig', days: 5 }] },
    done = work(whole, [move])
  if (isRefusal(done) || done.whole === undefined) throw new Error('It was refused')
  const starts = (base: Base) =>
    Object.fromEntries(
      Object.values(tableNamed(base, 'Jobs').records).map(({ id, values }) => [id, values['f_starts']]),
    )
  expect(starts(done.whole.base)).toEqual({ r_dig: '2026-01-10', r_wall: '2026-01-12', r_pour: '2026-01-07' })
  expect(pushesOthers(seenOf(whole), [move])).toBe(true)
  expect(pushesOthers(seenOf(whole), [{ ...move, push: 'never' }])).toBe(false)
  expect(saidOf(whole, { ...move, records: [{ id: 'r_pour', days: 1 }] })).toBe(
    saidOf(whole, { ...move, records: [{ id: 'r_nowhere', days: 1 }] }).replace('r_nowhere', 'r_pour'),
  )
  // Whoever may not change the dates moves nothing.
  const fixed = made(whole, { edit: 'setAccess', table: 'Jobs', fields: { Starts: { change: 'owner' } } })
  expect(saidOf(fixed, move)).toMatch(/Starts/)
})

test('pages lose what rests on something hidden, and whatever follows that', () => {
  const chart = (title: string, by: string) => ({
    ...{ title, kind: 'bars', table: 'Jobs', by },
    measure: { how: 'count' },
  })
  const whole = made(
    start,
    ...['Win', 'Price it'].map((name) => ({
      ...{ edit: 'addWorkflow', table: 'Jobs', name, on: true, when: 'pressed' },
      steps: [{ kind: 'set', values: { [name === 'Win' ? 'Stage' : 'Price']: { value: 'Done' } } }],
    })),
    { edit: 'addDashboard', name: 'Costs', widgets: [{ title: 'Rates', kind: 'number', table: 'Rates' }] },
    {
      edit: 'addDashboard',
      name: 'Desk',
      widgets: [
        {
          title: 'Jobs',
          kind: 'review',
          table: 'Jobs',
          fields: ['Name', { field: 'Price', edits: true }, { field: 'Stage', edits: true }],
          buttons: [
            { label: 'Done', values: { Stage: 'Done' } },
            { label: 'Cheap', values: { Price: '1' } },
          ],
        },
        { title: 'Of rates', kind: 'review', table: 'Rates', fields: ['Rate'] },
        chart('By stage', 'Stage'),
        chart('By price', 'Price'),
        { title: 'Run win', kind: 'button', does: { kind: 'run', workflow: 'Win' }, follows: { widget: 'Jobs' } },
        {
          title: 'Run price',
          kind: 'button',
          does: { kind: 'run', workflow: 'Price it' },
          follows: { widget: 'Jobs' },
        },
        { title: 'To costs', kind: 'button', does: { kind: 'page', page: 'Costs' } },
        { title: 'New job', kind: 'form', table: 'Jobs', fields: ['Name'] },
        { title: 'New price', kind: 'form', table: 'Jobs', fields: ['Name', 'Price'] },
      ],
    },
    { edit: 'setApp', name: 'Desk', opens: true },
    {
      ...{ edit: 'addView', table: 'Jobs', name: 'Costs by job', kind: 'chart' },
      chart: { kind: 'bars', by: 'Price', measure: { how: 'count' } },
    },
    ...rules,
  )
  const seen = seenOf(whole)
  expect(seen.app).toEqual(whole.app)
  expect(Object.values(seen.dashboards).map(({ name }) => name)).toEqual(['Desk'])
  const [desk] = Object.values(seen.dashboards)
  expect(desk?.widgets.map(({ title }) => title)).toEqual(['Jobs', 'By stage', 'Run win', 'New job'])
  expect(desk?.widgets[0]).toMatchObject({
    fields: [{ field: 'f_name' }, { field: 'f_stage' }],
    buttons: [{ label: 'Done' }],
  })
  expect(Object.values(tableNamed(seen, 'Jobs').views).map(({ name }) => name)).not.toContain('Costs by job')
  expect(JSON.stringify([seen, describeBase(seen)])).not.toMatch(/Costs|Rates|Price|f_price|r_pour|Cheap/)
  // Owners have all of it.
  expect(seenBy(whole, 'u_ann', 'owner')).toBe(whole)
})

test('synced tables do not say where they are filled from', () => {
  const whole = made(start, ...rules),
    jobs = tableNamed(whole, 'Jobs'),
    filled: Base = {
      ...whole,
      tables: {
        ...whole.tables,
        t_jobs: {
          ...jobs,
          source: { kind: 'view', name: 'The rates of Ann' },
        },
      },
    }
  expect(tableNamed(seenOf(filled), 'Jobs').source).toEqual({ kind: 'view', name: 'elsewhere' })
  expect(tableNamed(seenBy(filled, 'u_ann', 'owner'), 'Jobs').source?.name).toBe('The rates of Ann')
})
