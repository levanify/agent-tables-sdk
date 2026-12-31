import { describe, expect, test } from 'vitest'
import { ann, attempt, crm, fieldNamed, made } from './base.testing.ts'
import { idsFrom, type RawEdit } from './change.ts'
import { describeBase, describeRecords } from './describe.ts'
import { type Due, due } from './due.ts'
import { type Base, base as baseShape, type Schedule } from './model.ts'
import { isRefusal } from './refusal.ts'
import { nextAfter } from './schedule.ts'
import { stored } from './schema.ts'
import type { Json } from './tree.ts'
import { carryOut, type Message, type Way } from './workflows.ts'

const shop: Base = made(
  crm,
  {
    edit: 'addTable',
    id: 't_tasks',
    name: 'Tasks',
    fields: [
      { name: 'Name', kind: 'text' },
      { name: 'Person', kind: 'link', table: 'People' },
      { name: 'Done', kind: 'checkbox' },
      { name: 'Hours', kind: 'number' },
      { name: 'Note', kind: 'long' },
    ],
  },
  {
    edit: 'addRecords',
    table: 'Tasks',
    records: [
      { id: 'r_call', values: { Name: 'Call', Person: 'Ada', Hours: 2 } },
      { id: 'r_write', values: { Name: 'Write', Person: 'Ada', Done: true } },
      { id: 'r_visit', values: { Name: 'Visit', Person: 'Bob' } },
    ],
  },
)
const workflow = (parts: object, base = shop): Base =>
  made(base, { edit: 'addWorkflow', id: 'w_1', name: 'W', table: 'People', ...parts })
const refusal = (parts: object): string => {
  const done = attempt(shop, { edit: 'addWorkflow', name: 'W', table: 'People', ...parts })
  return isRefusal(done) ? done.message : 'done'
}
const context = () => ({ id: idsFrom('run'), now: '2026-01-05T10:00:00.000Z', ...ann })
function run(base: Base, records: readonly string[], data?: Json, way?: Way) {
  const one = base.workflows.w_1
  if (one === undefined) throw new Error('No workflow')
  return carryOut(base, { workflow: one, records, data }, context(), way)
}
const values = (base: Base, table: string, id: string) => {
  const found = describeRecords(base, { table, ids: [id] }, 0, 1)
  if (isRefusal(found)) throw new Error(found.message)
  return found.records[0]?.values
}
const names = (base: Base, table: string) => {
  const found = describeRecords(base, { table }, 0, 100)
  if (isRefusal(found)) throw new Error(found.message)
  return found.records.map((one) => one.values.Name)
}
/** What a change sets off. */
function sets(base: Base, ...edits: readonly RawEdit[]): readonly Due[] {
  const done = attempt(base, ...edits)
  if (isRefusal(done)) throw new Error(done.message)
  return due(base, done.base, { puts: done.puts, via: 'web' })
}
const setPerson = (id: string, values: object): RawEdit => ({
  edit: 'setValues',
  table: 'People',
  records: [{ id, values }],
})

describe('what sets a workflow off', () => {
  test('a change, or only one of certain fields', () => {
    const any = workflow({ when: 'changed' })
    expect(sets(any, setPerson('r_ada', { Deal: 5 }))).toMatchObject([{ records: ['r_ada'] }])
    expect(sets(any, { edit: 'addRecords', table: 'People', records: [{ values: { Name: 'New' } }] })).toEqual([])
    expect(sets(any, { edit: 'moveRecords', table: 'People', records: ['r_cy'], before: 'r_ada' })).toEqual([])
    const deal = workflow({ when: 'changed', fields: ['Deal'] })
    expect(sets(deal, setPerson('r_ada', { Stage: 'Lost' }))).toEqual([])
    expect(sets(deal, setPerson('r_ada', { Deal: 5 }))).toHaveLength(1)
  })
  test('a change of the other end of a link, and of a formula', () => {
    const links = workflow({ table: 'Companies', when: 'changed', fields: ['People'] })
    expect(sets(links, setPerson('r_ada', { Company: 'Bolt' }))[0]?.records).toEqual(['r_acme', 'r_bolt'])
    const twice = made(shop, {
      edit: 'addField',
      table: 'People',
      field: { name: 'Big', kind: 'formula', formula: '{Deal} > 1000' },
    })
    const big = workflow({ when: 'changed', fields: ['Big'] }, twice)
    expect(sets(big, setPerson('r_ada', { Deal: 5 }))).toEqual([])
    expect(sets(big, setPerson('r_ada', { Deal: 5_000 }))).toHaveLength(1)
  })
  test('setting up a field anew is not a change of its records', () => {
    const base = workflow({ when: 'changed' })
    expect(sets(base, { edit: 'changeField', table: 'People', field: 'Deal', kind: 'text' })).toEqual([])
  })
  test('a comment, with its text', () => {
    const base = workflow({ when: 'commented', steps: [{ kind: 'set', values: { Name: '{comment.text}' } }] })
    const found = sets(base, { edit: 'addComment', table: 'People', record: 'r_ada', text: 'Hello' })
    expect(found).toMatchObject([{ records: ['r_ada'], data: { text: 'Hello', by: 'Ann' } }])
    expect(values(run(base, ['r_ada'], found[0]?.data).base, 'People', 'r_ada')).toMatchObject({ Name: 'Hello' })
  })
  test('a schedule, a webhook and a press wait for something else than a change', () => {
    const daily = { every: 'day', at: '09:00', zone: 'UTC' }
    for (const parts of [{ when: 'schedule', schedule: daily }, { when: 'webhook' }, { when: 'pressed' }])
      expect(sets(workflow(parts), setPerson('r_ada', { Deal: 5 }))).toEqual([])
  })
})

describe('steps', () => {
  test('text mixes fields and words, and a field alone keeps its kind', () => {
    const base = workflow({
      steps: [
        {
          kind: 'add',
          table: 'Tasks',
          values: {
            Name: 'Call {Name}',
            Hours: { text: '{Deal}' },
            Note: { text: '{Name} pays {Deal} on {Next call}' },
            Person: { record: true },
          },
        },
      ],
    })
    const after = run(base, ['r_ada', 'r_bob']).base
    expect(names(after, 'Tasks')).toEqual(['Call', 'Write', 'Visit', 'Call Ada', 'Call Bob'])
    const [task] = Object.values(after.tables.t_tasks?.records ?? {}).slice(-2)
    expect(values(after, 'Tasks', task?.id ?? '')).toMatchObject({
      Hours: 100.1,
      Note: 'Ada pays $100.10 on 2026-02-01',
      Person: [{ id: 'r_ada', name: 'Ada' }],
    })
  })
  const openTasks = {
    id: 's_open',
    kind: 'find',
    table: 'Tasks',
    filter: { rules: [{ field: 'Done', test: 'is', value: false }] },
    equals: { Person: { record: true } },
  }
  test('each record finds its own, and later steps change, comment on and delete them', () => {
    const base = workflow({
      steps: [
        openTasks,
        { kind: 'change', of: 's_open', values: { Note: '{s_open.Name} for {Name}' } },
        { kind: 'comment', of: 's_open', text: 'Reminded about {s_open.Name}' },
        { kind: 'change', link: 'Company', values: { Name: 'Company of {Name}' } },
      ],
    })
    const done = run(base, ['r_ada', 'r_bob'])
    expect(done.steps.map(({ says }) => says)).toEqual([
      'Find 2 records in Tasks',
      'Change 2 records in Tasks',
      'Comment on 2 records in Tasks',
      'Change 1 record in Companies',
    ])
    expect(values(done.base, 'Tasks', 'r_call')).toMatchObject({ Note: 'Call for Ada' })
    expect(values(done.base, 'Tasks', 'r_visit')).toMatchObject({ Note: 'Visit for Bob' })
    expect(values(done.base, 'Tasks', 'r_write')).not.toHaveProperty('Note')
    expect(Object.values(done.base.comments).map(({ text }) => text)).toEqual([
      'Reminded about Call',
      'Reminded about Visit',
    ])
    const cleared = workflow({ steps: [openTasks, { kind: 'delete', of: 's_open' }, { kind: 'delete' }] })
    const after = run(cleared, ['r_ada']).base
    expect(names(after, 'Tasks')).toEqual(['Write', 'Visit'])
    expect(names(after, 'People')).toEqual(['Bob', 'Cy'])
  })
  test('a blank value or one that does not fit finds nothing', () => {
    const base = workflow({
      when: 'webhook',
      steps: [
        { id: 's_who', kind: 'find', table: 'People', equals: { Name: '{hook.name}' } },
        { kind: 'delete', of: 's_who' },
      ],
    })
    expect(names(run(base, [], { name: 'ada' }).base, 'People')).toEqual(['Bob', 'Cy'])
    for (const data of [{}, { name: '' }, { name: null }, [], 'x', null])
      expect(names(run(base, [], data).base, 'People')).toEqual(['Ada', 'Bob', 'Cy'])
  })
  test('"if" sends each record one way, and looks at found records and texts', () => {
    const lead = { filter: { rules: [{ field: 'Stage', test: 'is', value: 'Lead' }] } }
    const base = workflow({
      steps: [
        {
          kind: 'if',
          ...lead,
          yes: [{ kind: 'set', values: { Tags: 'VIP' } }],
          no: [{ kind: 'set', values: { Tags: 'Press' } }],
        },
      ],
    })
    const after = run(base, ['r_ada', 'r_cy']).base
    expect(values(after, 'People', 'r_ada')).toMatchObject({ Tags: ['VIP'] })
    expect(values(after, 'People', 'r_cy')).toMatchObject({ Tags: ['Press'] })
    const none = workflow({
      steps: [openTasks, { kind: 'if', of: 's_open', no: [{ kind: 'add', table: 'Tasks', values: { Name: 'Call' } }] }],
    })
    expect(run(none, ['r_ada']).puts).toEqual([])
    expect(names(run(none, ['r_cy']).base, 'Tasks')).toHaveLength(4)
    const paid = workflow({
      when: 'webhook',
      steps: [
        {
          kind: 'if',
          text: '{hook.type}',
          is: 'paid',
          yes: [{ kind: 'add', table: 'Tasks', values: { Name: 'Thank {hook.from.0.name}' } }],
        },
      ],
    })
    expect(names(run(paid, [], { type: 'Paid', from: [{ name: 'Zoe' }] }).base, 'Tasks')).toContain('Thank Zoe')
    expect(run(paid, [], { type: 'open' }).puts).toEqual([])
  })
  test('"repeat" goes through what was found, one record at a time', () => {
    const base = workflow({
      when: 'schedule',
      schedule: { every: 'hour', minute: 0, zone: 'UTC' },
      steps: [
        { id: 's_all', kind: 'find', table: 'People', sorts: [{ field: 'Name', down: true }], limit: 2 },
        {
          kind: 'repeat',
          of: 's_all',
          steps: [
            { id: 's_new', kind: 'add', table: 'Tasks', values: { Name: 'Ask {s_all.Name}' } },
            { kind: 'comment', of: 's_new', text: 'For {s_all.Name}, one of {s_all}' },
          ],
        },
        { kind: 'add', table: 'Tasks', values: { Name: '{s_all}: {s_all.Name}' } },
      ],
    })
    const after = run(base, []).base
    expect(names(after, 'Tasks').slice(3)).toEqual(['Ask Cy', 'Ask Bob', '2: Cy, Bob'])
    expect(Object.values(after.comments).map(({ text }) => text)).toEqual(['For Cy, one of 1', 'For Bob, one of 1'])
  })
  test('all of it happens or none, and it says which part was wrong', () => {
    const base = workflow({
      steps: [
        { kind: 'set', values: { Stage: 'Lost' } },
        { kind: 'set', values: { Deal: '{Name}' } },
      ],
    })
    expect(run(base, ['r_ada'])).toMatchObject({ base, puts: [], problem: 'Deal needs a number, not "Ada"' })
    const slow = workflow({ steps: [{ kind: 'set', values: { Stage: 'Lost' } }] })
    expect(run(slow, ['r_ada'], undefined, { isLate: () => true })).toMatchObject({ puts: [] })
  })
  test('trying it shows what each step would do', () => {
    const base = workflow({
      steps: [
        { kind: 'set', values: { Stage: 'Lost' } },
        { kind: 'send', url: 'https://x.example/{record}', body: '{"who": "{Name}"}' },
      ],
    })
    expect(run(base, ['r_ada'], undefined, { shows: true }).steps).toMatchObject([
      { shows: [{ did: 'changed', table: 'People', record: 'Ada', values: { Stage: 'Lost' } }] },
      { shows: [{ did: 'sent', url: 'https://x.example/r_ada', body: '{"who":"Ada"}' }] },
    ])
  })
})

describe('what is sent', () => {
  const sent = (step: object, record = 'r_ada', base = shop) =>
    run(workflow({ steps: [{ kind: 'send', url: 'https://x.example/', ...step }] }, base), [record]).sends[0] as
      | Message
      | undefined
  const odd = made(shop, setPerson('r_ada', { Name: '"}, {"a": "\n&é/../ü✓' }))
  test('values cannot break out of JSON, an address, a form or a header', () => {
    const body = '{"name": "{Name}", "deal": "{Deal}", "all": ["Hi {Name}"], "none": "{Tags}"}'
    expect(JSON.parse(sent({ body }, 'r_ada', odd)?.body ?? '')).toEqual({
      name: '"}, {"a": "\n&é/../ü✓',
      deal: 100.1,
      all: ['Hi "}, {"a": "\n&é/../ü✓'],
      none: null,
    })
    const url = new URL(sent({ url: 'https://x.example/a/{Name}?q={Name}' }, 'r_ada', odd)?.url ?? '')
    expect([url.host, url.pathname.split('/').length, url.searchParams.get('q')]).toEqual([
      'x.example',
      3,
      '"}, {"a": "\n&é/../ü✓',
    ])
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Name': '{Name}' }
    const form = sent({ headers, body: 'name={Name}&x=1' }, 'r_ada', odd)
    expect(Object.fromEntries(new URLSearchParams(form?.body))).toEqual({ name: '"}, {"a": "\n&é/../ü✓', x: '1' })
    expect(form?.headers['X-Name']).toBe('"}, {"a": " &é/../ü')
  })
  test('the whole record goes when the body is left out', () => {
    expect(sent({ method: 'PUT' })).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'application/json' } })
    expect(JSON.parse(sent({})?.body ?? '')).toMatchObject({
      workflow: 'W',
      table: 'People',
      record: { id: 'r_ada', name: 'Ada', values: { Stage: 'Lead' } },
    })
    expect(sent({ method: 'GET' })).not.toHaveProperty('body')
  })
  test('what cannot work or would leak is refused at once', () => {
    const step = (parts: object) => refusal({ steps: [{ kind: 'send', url: 'https://x.example/', ...parts }] })
    expect(step({ headers: { Authorization: 'Bearer 1' } })).toContain('secret header')
    expect(step({ headers: { 'X-Api-Key': '1' } })).toContain('secret header')
    expect(step({ headers: { Host: 'y.example' } })).toContain('sets this header itself')
    expect(step({ url: 'https://{Name}/x' })).toContain('Write out the host')
    expect(step({ url: 'https://{Name}.x.example' })).toContain('Write out the host')
    expect(step({ body: '{"deal": {Deal}}' })).toContain('not JSON')
    expect(step({ method: 'GET', body: '{}' })).toContain('GET sends no body')
  })
})

describe('setting one up', () => {
  test('mistakes are refused with the reason', () => {
    const daily = { every: 'day', at: '09:00', zone: 'UTC' }
    expect(refusal({ steps: [{ kind: 'set', values: { Name: 'Hi {Nmae}' } }] })).toContain('no field "Nmae"')
    expect(refusal({ steps: [{ kind: 'set', values: { Name: '{hook.x}' } }] })).toContain('when a webhook')
    expect(refusal({ steps: [{ kind: 'delete', of: 's_x' }] })).toContain('no step s_x before this one')
    expect(refusal({ when: 'webhook', steps: [{ kind: 'set', values: {} }] })).toContain('without a record')
    expect(refusal({ when: 'schedule' })).toContain('Say in schedule')
    expect(refusal({ when: 'schedule', schedule: { ...daily, zone: 'Mars' } })).toContain('not a time zone')
    expect(refusal({ when: 'schedule', schedule: { every: 'minutes', minutes: 5 } })).toContain('15')
    expect(refusal({ when: 'schedule', schedule: { ...daily, every: 'once', date: '2020-01-01' } })).toContain('passed')
    expect(refusal({ schedule: daily })).toContain('Only a workflow with')
    expect(refusal({ fields: ['Name'] })).toContain('Only "changed"')
    expect(refusal({ steps: [{ kind: 'if', yes: [] }] })).toContain('Say what "if" looks at')
    const find = { id: 's_a', kind: 'find', table: 'Tasks' }
    expect(refusal({ steps: [find, find] })).toContain('taken')
    expect(
      refusal({
        steps: [
          { kind: 'if', text: 'a', is: 'a', yes: [find] },
          { kind: 'delete', of: 's_a' },
        ],
      }),
    ).toContain('no step s_a')
  })
  test('what an agent reads, it can write back', () => {
    const base = workflow({
      when: 'changed',
      filter: { rules: [{ field: 'Stage', test: 'is', value: 'Lead' }] },
      fields: ['Deal', 'Stage'],
      steps: [
        {
          id: 's_open',
          kind: 'find',
          table: 'Tasks',
          filter: { rules: [{ field: 'Name', test: 'contains', value: 'a' }] },
          equals: { Person: { record: true } },
          sorts: [{ field: 'Name', down: true }],
          limit: 5,
        },
        { id: 's_change', kind: 'change', of: 's_open', values: { Hours: { from: 'Deal' }, Name: { value: '{x}' } } },
        { id: 's_link', kind: 'change', link: 'Company', values: { Name: 'Of {Name}' } },
        {
          id: 's_if',
          kind: 'if',
          of: 's_open',
          filter: { match: 'any', rules: [{ field: 'Hours', test: 'more', value: 1 }] },
          text: '{Stage}',
          is: 'lead',
          yes: [{ id: 's_say', kind: 'comment', text: '{s_open}: {s_open.Name} {record}' }],
          no: [{ id: 's_gone', kind: 'delete', of: 's_open' }],
        },
        {
          id: 's_each',
          kind: 'repeat',
          of: 's_open',
          steps: [{ id: 's_in', kind: 'comment', of: 's_open', text: 'x' }],
        },
        {
          id: 's_send',
          kind: 'send',
          url: 'https://x.example/{Next call}',
          method: 'PATCH',
          headers: { 'X-Deal': '{Deal}' },
          body: '{"a": {"b": "{s_open.Name}"}}',
        },
      ],
    })
    const [shown] = describeBase(base).workflows
    if (shown === undefined) throw new Error('No workflow')
    expect(JSON.stringify(shown)).not.toMatch(/f_\w/)
    const { id, ...parts } = shown
    const again = made(made(base, { edit: 'deleteWorkflow', workflow: id }), { edit: 'addWorkflow', id, ...parts })
    expect(again.workflows).toEqual(base.workflows)
    expect(stored(baseShape)(JSON.parse(JSON.stringify(base)))).toEqual(base)
  })
  test('one saved before there were step IDs, schedules and methods still opens and runs', () => {
    const name = fieldNamed(shop, 'People', 'Name').id,
      old = {
        id: 'w_1',
        name: 'Old',
        order: 1,
        on: true,
        table: 't_people',
        when: 'added',
        steps: [
          { kind: 'set', values: { [name]: { value: 'New' } } },
          { kind: 'add', table: 't_tasks', values: {} },
          { kind: 'send', url: 'https://x.example/' },
        ],
      }
    const base = stored(baseShape)({ ...shop, workflows: { w_1: old } })
    expect(base.workflows.w_1).toEqual(old)
    const done = run(base, ['r_ada'])
    expect(done.sends).toHaveLength(1)
    expect(values(done.base, 'People', 'r_ada')).toMatchObject({ Name: 'New' })
    expect(made(base, { edit: 'changeWorkflow', workflow: 'Old', name: 'Renamed' }).workflows.w_1).toMatchObject({
      name: 'Renamed',
      steps: old.steps,
    })
  })
  test('deleting a field or table never makes a workflow do more', () => {
    const steps = [
      { id: 's_a', kind: 'find', table: 'Tasks', filter: { rules: [{ field: 'Note', test: 'filled' }] } },
      { kind: 'delete', of: 's_a' },
    ]
    const base = made(workflow({ steps }), { edit: 'deleteField', table: 'Tasks', field: 'Note' })
    expect(run(base, ['r_ada'])).toMatchObject({ puts: [], problem: expect.stringContaining('was deleted') })
    expect(made(base, { edit: 'changeWorkflow', workflow: 'W', name: 'X' }).workflows.w_1?.name).toBe('X')
    const gone = made(workflow({ steps }), { edit: 'deleteTable', table: 'Tasks' })
    expect(run(gone, ['r_ada'])).toMatchObject({ problem: 'The table that this step needs was deleted' })
    expect(() => describeBase(gone)).not.toThrow()
    const wrote = made(workflow({ steps: [{ kind: 'set', values: { Active: true, Tags: 'VIP' } }] }), {
      edit: 'deleteField',
      table: 'People',
      field: 'Tags',
    })
    expect(values(run(wrote, ['r_ada']).base, 'People', 'r_ada')).toMatchObject({ Active: true })
  })
})

describe('schedules', () => {
  const at = (text: string) => Date.parse(text)
  const next = (schedule: object, after: string, times = 1): readonly string[] => {
    const all: string[] = []
    let now = at(after)
    for (let count = 0; count < times; count++) {
      const moment = nextAfter(schedule as Schedule, now)
      if (moment === undefined) break
      all.push(new Date(moment).toISOString().slice(0, 16))
      now = moment
    }
    return all
  }
  test('days, weeks and months follow the clocks of the zone', () => {
    const at = { at: '09:00', zone: 'Asia/Singapore' }
    expect(next({ every: 'day', ...at }, '2026-01-05T00:59:00Z', 2)).toEqual(['2026-01-05T01:00', '2026-01-06T01:00'])
    expect(next({ every: 'week', on: ['mon', 'fri'], ...at }, '2026-01-05T01:00:00Z', 2)).toEqual([
      '2026-01-09T01:00',
      '2026-01-12T01:00',
    ])
    expect(next({ every: 'month', day: 31, ...at }, '2026-01-31T02:00:00Z', 3)).toEqual([
      '2026-02-28T01:00',
      '2026-03-31T01:00',
      '2026-04-30T01:00',
    ])
  })
  test('nothing is left out and nothing runs twice when the clocks change', () => {
    // 02:30 is skipped on 8 March, and 01:30 comes twice on 1 November.
    const zone = 'America/New_York'
    expect(next({ every: 'day', at: '02:30', zone }, '2026-03-07T08:00:00Z', 3)).toEqual([
      '2026-03-08T07:30',
      '2026-03-09T06:30',
      '2026-03-10T06:30',
    ])
    expect(next({ every: 'day', at: '01:30', zone }, '2026-10-31T06:00:00Z', 3)).toEqual([
      '2026-11-01T05:30',
      '2026-11-02T06:30',
      '2026-11-03T06:30',
    ])
    expect(next({ every: 'hour', minute: 30, zone }, '2026-11-01T04:45:00Z', 3)).toEqual([
      '2026-11-01T05:30',
      '2026-11-01T06:30',
      '2026-11-01T07:30',
    ])
  })
  test('minutes and hours, also where the zone is not whole hours from UTC', () => {
    expect(next({ every: 'minutes', minutes: 15 }, '2026-01-05T10:07:00Z', 2)).toEqual([
      '2026-01-05T10:15',
      '2026-01-05T10:30',
    ])
    expect(next({ every: 'hour', minute: 0, zone: 'Asia/Kolkata' }, '2026-01-05T10:07:00Z')).toEqual([
      '2026-01-05T10:30',
    ])
  })
  test('one time runs once', () => {
    const once = { every: 'once', date: '2026-03-01', at: '09:00', zone: 'Europe/Paris' }
    expect(next(once, '2026-01-05T10:00:00Z', 3)).toEqual(['2026-03-01T08:00'])
  })
})
