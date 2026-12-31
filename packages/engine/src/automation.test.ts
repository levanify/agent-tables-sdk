import { describe, expect, test } from 'vitest'
import { appRequest, apps, describeApps, keptIn } from './apps.ts'
import { ann, attempt, crm, made } from './base.testing.ts'
import { fileOfBase } from './base-file.ts'
import { idsFrom } from './change.ts'
import { describeBase } from './describe.ts'
import { appNames, type Base, base as baseShape, type Workflow } from './model.ts'
import { isRefusal } from './refusal.ts'
import { reportKinds, reportOf } from './report.ts'
import { stored } from './schema.ts'
import type { Json } from './tree.ts'
import { carryOut, type Script, tryOut, type Way } from './workflows.ts'

const people = {
  u_ann: { id: 'u_ann', name: 'Ann' },
  u_ben: { id: 'u_ben', name: 'Ben' },
}
const team: Base = made(
  { ...crm, people },
  { edit: 'addField', table: 'People', field: { name: 'Email', kind: 'email' } },
  { edit: 'addField', table: 'People', field: { name: 'Owner', kind: 'person', many: true } },
  {
    edit: 'setValues',
    table: 'People',
    records: [
      { id: 'r_ada', values: { Email: 'ada@example.com', Owner: ['u_ann'] } },
      { id: 'r_bob', values: { Email: 'ADA@example.com', Owner: ['u_ben', 'u_ann'] } },
    ],
  },
)
const add = (steps: readonly object[], parts: object = {}) =>
  ({ edit: 'addWorkflow', id: 'w_1', name: 'W', table: 'People', when: 'pressed', steps, ...parts }) as const
const withSteps = (steps: readonly object[], parts?: object): Base => made(team, add(steps, parts))
const refusal = (...steps: readonly object[]): string => {
  const done = attempt(team, add(steps))
  return isRefusal(done) ? done.message : 'done'
}
const workflowOf = (base: Base): Workflow => {
  const one = base.workflows.w_1
  if (one === undefined) throw new Error('No workflow')
  return one
}
const run = (base: Base, records: readonly string[], way?: Way, data?: Json) =>
  carryOut(
    base,
    { workflow: workflowOf(base), records, data },
    { id: idsFrom('run'), now: '2026-01-05T10:00:00.000Z', ...ann },
    way,
  )
const shown = (base: Base, record: string, way: object = {}) => {
  const tried = tryOut(base, workflowOf(base), { record, data: undefined }, { now: '2026-01-05T10:00:00.000Z', ...way })
  if (isRefusal(tried)) throw new Error(tried.message)
  return tried
}
/** Everything there, as an agent sees it. */
const stepsShown = (base: Base) => describeBase(base).workflows[0]?.steps
/** What is kept when an agent writes back what it read. */
const again = (base: Base) => {
  const steps = stepsShown(base) as readonly object[]
  return workflowOf(withSteps(steps, { name: 'Again' })).steps
}
const log = (name: string) => ({ kind: 'add', table: 'Companies', values: { Name: name } })
const branch = (...yes: readonly object[]) => ({ kind: 'if', text: '1', is: '1', yes, no: [] })
const companies = (base: Base) =>
  Object.values(base.tables.t_companies?.records ?? {}).flatMap(({ values }) => Object.values(values))

describe('steps inside each other', () => {
  test('go three deep, and no deeper', () => {
    const base = withSteps([branch(branch(branch(log('Deep'))))])
    expect(companies(run(base, ['r_ada']).base)).toContain('Deep')
    expect(refusal(branch(branch(branch(branch(log('Deeper'))))))).toContain('at most 3 deep')
  })
  test('a repeat in a repeat sees the records of both, and all of them together stay in bounds', () => {
    const base = withSteps([
      { id: 's_all', kind: 'find', table: 'People' },
      {
        kind: 'repeat',
        of: 's_all',
        steps: [
          { id: 's_firms', kind: 'find', table: 'Companies' },
          { kind: 'repeat', of: 's_firms', steps: [branch(log('{s_all.Name} at {s_firms.Name}'))] },
        ],
      },
    ])
    const made = companies(run(base, ['r_ada']).base)
    expect(made).toEqual(expect.arrayContaining(['Ada at Acme', 'Ada at Bolt', 'Cy at Bolt']))
    expect(made).toHaveLength(2 + 6)

    const many = {
      edit: 'addRecords',
      table: 'People',
      records: Array.from({ length: 40 }, (_, at) => ({ values: { Name: `P${at}` } })),
    } as const
    const crowd = attempt(base, many)
    if (isRefusal(crowd)) throw new Error(crowd.message)
    const twice = withMore(crowd.base, 'Companies', 40)
    const done = run(twice, ['r_ada'])
    expect(done.problem).toMatch(/at most 500/)
    expect(done.puts).toEqual([])
  })
  test('are read as they are written, and a workflow from before opens as it was', () => {
    const base = withSteps([branch(branch({ ...log('{Name}'), id: 's_in' }))])
    expect(stepsShown(base)).toMatchObject([
      { kind: 'if', yes: [{ kind: 'if', yes: [{ values: { Name: { text: '{Name}' } } }] }] },
    ])
    expect(again(base)).toEqual(workflowOf(base).steps)
    const old = {
      ...base,
      workflows: {
        w_old: {
          id: 'w_old',
          name: 'Old',
          order: 0,
          on: true,
          table: 't_people',
          when: 'added',
          steps: [{ kind: 'if', yes: [{ kind: 'delete' }], no: [] }],
        },
      },
    }
    expect(stored(baseShape)(JSON.parse(JSON.stringify(old))).workflows.w_old?.steps).toMatchObject(
      old.workflows.w_old.steps,
    )
  })
})
/** The base with this many more records in a table. */
function withMore(base: Base, table: string, count: number): Base {
  return made(base, {
    edit: 'addRecords',
    table,
    records: Array.from({ length: count }, (_, at) => ({ values: { Name: `N${at}` } })),
  })
}

describe('email', () => {
  const email = (parts: object) => ({ kind: 'email', to: 'a@example.com', subject: 'Hi', text: 'Hello', ...parts })
  test('goes once to each address and person, however they are given', () => {
    const base = withSteps([
      { id: 's_all', kind: 'find', table: 'People' },
      email({ to: 'boss@example.com, {Email}; {s_all.Email}\n{s_all.Owner}, {Owner}', subject: 'About {Name}' }),
    ])
    const { sends, problem } = run(base, ['r_ada'])
    expect(problem).toBeUndefined()
    expect(sends).toMatchObject([
      { step: 1, to: { person: 'u_ann' }, subject: 'About Ada', text: 'Hello' },
      { to: { person: 'u_ben' } },
      { to: { address: 'boss@example.com' } },
      { to: { address: 'ADA@example.com' } },
    ])
    expect(sends).toHaveLength(4)
    expect(shown(base, 'r_ada').steps[1]?.shows?.[0]).toEqual({
      did: 'emailed',
      to: 'Ann',
      subject: 'About Ada',
      text: 'Hello',
    })
  })
  test('a value in a record adds neither headers nor more addresses', () => {
    const base = made(withSteps([email({ to: '{Name}', subject: 'About {Name}' })]), {
      edit: 'setValues',
      table: 'People',
      records: [{ id: 'r_ada', values: { Name: 'x@example.com\r\nBcc: y@example.com, z@example.com' } }],
    })
    const { sends } = run(base, ['r_ada'])
    expect(sends).toHaveLength(1)
    expect(sends[0]).toMatchObject({ subject: 'About x@example.com Bcc: y@example.com, z@example.com' })
    expect(shown(base, 'r_ada').steps[0]?.shows).toMatchObject([{ problem: 'This is not an email address' }])
  })
  test('is refused without an address, with a wrong one, and for too many people', () => {
    expect(refusal(email({ to: ' ' }))).toBe('Say in "to" who gets the email')
    expect(refusal(email({ to: 'nobody' }))).toBe('"nobody" is not an email address')
    const many = Array.from({ length: 51 }, (_, at) => `p${at}@example.com`).join(',')
    expect(run(withSteps([email({ to: many })]), ['r_ada']).problem).toBe('An email goes to at most 50 people, not 51')
  })
  test('reads back as it is written, survives a deleted field, and takes no address along in a file', () => {
    const base = withSteps([email({ to: 'boss@example.com, {Email}', text: 'Dear {Name}' })])
    expect(stepsShown(base)).toMatchObject([{ to: 'boss@example.com, {Email}', text: 'Dear {Name}' }])
    const less = made(base, { edit: 'deleteField', table: 'People', field: 'Email' })
    expect(run(less, ['r_ada']).sends).toMatchObject([{ to: { address: 'boss@example.com' } }])
    expect(JSON.stringify(fileOfBase('Team', base))).not.toContain('boss@example.com')
  })
})

describe('other services', () => {
  test('a step names the connection and fills in the fields', () => {
    const base = withSteps([{ kind: 'app', app: 'slack', connection: 'Sales', fields: { text: 'New: {Name}' } }])
    expect(run(base, ['r_ada', 'r_bob']).sends).toEqual([
      { step: 0, app: 'slack', connection: 'Sales', fields: { text: 'New: Ada' } },
      { step: 0, app: 'slack', connection: 'Sales', fields: { text: 'New: Bob' } },
    ])
    expect(shown(base, 'r_ada').steps).toMatchObject([
      { says: 'Send 1 message to Slack, Sales', shows: [{ did: 'posted', fields: { text: 'New: Ada' } }] },
    ])
    expect(stepsShown(base)).toMatchObject([{ app: 'slack', connection: 'Sales', fields: { text: 'New: {Name}' } }])
  })
  test('a step with a field the service lacks, or without one it needs, is refused', () => {
    expect(refusal({ kind: 'app', app: 'jira', connection: 'J', fields: { text: 'x' } })).toBe(
      'Project for Jira is blank',
    )
    expect(refusal({ kind: 'app', app: 'slack', connection: 'S', fields: { text: 'x', channel: 'y' } })).toBe(
      'Slack has no field "channel". It has text',
    )
  })
  test('nobody can call a whole channel or leave the repository through a value', () => {
    const kept = { address: 'https://hooks.example.com/x', account: 'a@example.com', token: 'secret' }
    const body = (app: (typeof appNames)[number], fields: Record<string, string>) => {
      const made = appRequest(app, kept, fields)
      return isRefusal(made) ? made.message : JSON.stringify(made.body)
    }
    expect(body('slack', { text: '<!channel> & co' })).toBe('{"text":"&lt;!channel&gt; &amp; co"}')
    expect(body('googleChat', { text: '<users/all>' })).not.toContain('<users/all>')
    expect(body('discord', { text: '@everyone' })).toContain('"allowed_mentions":{"parse":[]}')
    expect(body('github', { repository: '../../user', title: 'x' })).toContain('GitHub needs a repository')
    expect(body('discord', { text: 'x'.repeat(3_000) }).length).toBeLessThan(2_100)
  })
  test('a connection needs what its service needs, and every service says what that is', () => {
    expect(keptIn('jira', { address: 'https://x.example.com', token: 't' })).toMatchObject({
      message: 'Jira needs this too: Email address of the account',
    })
    expect(keptIn('slack', { address: 'ftp://x' })).toMatchObject({ refused: 'invalid' })
    expect(keptIn('github', { token: 'a\nb' })).toMatchObject({ refused: 'invalid' })
    expect(keptIn('github', { token: 'abc' })).toEqual({ address: 'https://api.github.com', token: 'abc' })
    expect(describeApps().map(({ app }) => app)).toEqual(appNames)
    for (const app of Object.values(apps)) expect(app.how).not.toBe('')
  })
})

describe('scripts', () => {
  const script = (parts: object = {}) => ({
    id: 's_sum',
    kind: 'script',
    input: { deal: '{Deal}', text: 'For {Name}' },
    code: 'output = {sum: input.deal * 2}',
    ...parts,
  })
  const seen: Script[] = []
  const answer = (one: Script) => {
    seen.push(one)
    return { output: { sum: Number((one.input as { deal: number }).deal) * 2, words: ['a', 'b'] } }
  }
  test('a run waits for its scripts and changes nothing until then', () => {
    const base = withSteps([log('Before'), script(), log('{s_sum.output.sum} {s_sum.output.words.1}')])
    const waits = run(base, ['r_ada', 'r_bob'], { answer: () => undefined })
    expect(waits).toMatchObject({ puts: [], sends: [], steps: [] })
    expect(waits.wants).toEqual([
      { code: 'output = {sum: input.deal * 2}', input: { deal: 100.1, text: 'For Ada' } },
      { code: 'output = {sum: input.deal * 2}', input: { deal: 1200.2, text: 'For Bob' } },
    ])
    const done = run(base, ['r_ada', 'r_bob'], { answer })
    expect(done.wants).toBeUndefined()
    expect(companies(done.base)).toEqual(expect.arrayContaining(['Before', '200.2 b', '2400.4 b']))
    expect(shown(base, 'r_ada', { answer }).steps[1]).toMatchObject({
      says: 'Run the script 1 time',
      shows: [{ did: 'gave', output: { sum: 200.2 } }],
    })
  })
  test('a script that fails undoes the run, and without a server there is none', () => {
    const base = withSteps([log('Before'), script()])
    const failed = run(base, ['r_ada'], { answer: () => ({ problem: 'Line 1: no' }) })
    expect(failed).toMatchObject({ puts: [], problem: 'The script did not work: Line 1: no' })
    expect(run(base, ['r_ada']).problem).toBe('Scripts run on a server, and there is none here')
  })
  test('its output can be used after it only, and reads back by the same words', () => {
    const base = withSteps([script(), log('{s_sum.output.sum}')])
    expect(stepsShown(base)).toMatchObject([
      { input: { deal: '{Deal}', text: 'For {Name}' }, code: 'output = {sum: input.deal * 2}' },
      { values: { Name: { text: '{s_sum.output.sum}' } } },
    ])
    expect(again(base)).toEqual(workflowOf(base).steps)
    expect(refusal(log('{s_sum.output.sum}'), script())).not.toBe('done')
    expect(refusal(branch(script()), log('{s_sum.output.sum}'))).not.toBe('done')
  })
})

describe('what programs hear about changes', () => {
  const report = (edit: Parameters<typeof attempt>[1], wanted = {}) => {
    const done = attempt(team, edit)
    if (isRefusal(done)) throw new Error(done.message)
    return reportOf(team, done.base, done.puts, { kinds: reportKinds, ...wanted })
  }
  test('says which records and fields changed, by name with the values after', () => {
    const edit = { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Deal: 7 } }] } as const
    expect(report(edit)).toEqual({
      changes: [
        {
          kind: 'changed',
          table: { id: 't_people', name: 'People' },
          record: { id: 'r_ada', name: 'Ada' },
          values: { Deal: 7 },
        },
      ],
      more: 0,
    })
    expect(report(edit, { table: 't_companies' }).changes).toEqual([])
    expect(report(edit, { kinds: ['added'] }).changes).toEqual([])
  })
  test('records that come and go, also with their table, and comments', () => {
    expect(report({ edit: 'addRecords', table: 'Companies', records: [{ values: { Name: 'New' } }] })).toMatchObject({
      changes: [{ kind: 'added', record: { name: 'New' }, values: { Name: 'New' } }],
    })
    expect(
      report({ edit: 'deleteTable', table: 'People' }).changes.map(({ kind, record }) => [kind, record.name]),
    ).toEqual(
      expect.arrayContaining([
        ['deleted', 'Ada'],
        ['deleted', 'Bob'],
        ['deleted', 'Cy'],
      ]),
    )
    expect(report({ edit: 'addComment', table: 'People', record: 'r_ada', text: 'Hi' }).changes).toMatchObject([
      { kind: 'commented', record: { name: 'Ada' }, comment: { by: 'Ann', text: 'Hi' } },
    ])
  })
  test('a very large change names the first ones and counts the rest', () => {
    const records = Array.from({ length: 510 }, (_, at) => ({ values: { Name: `N${at}` } }))
    const { changes, more } = report({ edit: 'addRecords', table: 'Companies', records })
    expect([changes.length, more]).toEqual([500, 10])
  })
})
