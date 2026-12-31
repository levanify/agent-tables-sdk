/** Workflows that changes and schedules set off, where the program is killed or ended around them. */
import { beforeAll, expect, test } from 'vitest'
import {
  addPerson,
  company,
  day,
  forAll,
  greeting,
  minute,
  newBase,
  Program,
  receiver,
  setDeal,
  sleep,
} from './support.ts'

let program: Program
let far: Awaited<ReturnType<typeof receiver>>
beforeAll(async () => {
  const [started, end] = await forAll(async () => {
    far = await receiver()
    return Program.start({ SEND_TO: far.host })
  })
  program = started
  return end
})
const page = (method: string, path: string, body?: unknown) => program.page(method, path, body)
const log = (Text: string) => ({ kind: 'add', table: 'Log', values: { Text } })
const flow = (id: string, when: string, steps: readonly object[], more: object = {}) => ({
  ...{ edit: 'addWorkflow', table: 'People', id: `w_${id}`, name: id, when, steps },
  ...more,
})
const script = { id: 's_js', kind: 'script', input: { name: '{Name}' }, code: 'output = "Hi " + input.name' }

test('what a change, a form, a webhook, a button and an agent set off is done and noted once when they are answered', async () => {
  const base = await newBase(page),
    send = { kind: 'send', url: `http://${far.host}/deal`, body: '"{Deal}"' }
  await base.edit(
    { edit: 'addForm', id: 'm_ask', table: 'People', name: 'Ask', open: true, questions: [{ field: 'Name' }] },
    flow('Deal', 'changed', [log('Deal {Deal}'), send], { fields: ['Deal'] }),
    flow('Form', 'submitted', [log('Asked {Name}')]),
    flow('Hook', 'webhook', [log('Hook {hook.name}')]),
    flow('Press', 'pressed', [log('Pressed {Name}')]),
    flow('Script', 'pressed', [script, log('{s_js.output}')]),
  )
  const { address } = (await page('POST', `${base.path}/webhooks`, { workflow: 'w_Hook' })).body
  const post = (path: string, body: object) =>
    program.fetch(path, { method: 'POST', headers: { Origin: program.origin }, body: JSON.stringify(body) })
  const agent = async () =>
    program.agent('POST', `${base.v1}/edits`, { revision: await base.revision(), says: 'Raise', edits: [setDeal(3)] })
  await base.edit(setDeal(2))
  expect((await post(`/api/forms/${base.id}/m_ask`, { answers: { f_name: 'Grace' } })).status).toBe(200)
  expect((await post(new URL(address).pathname, { name: 'Alan' })).status).toBe(200)
  for (const workflow of ['w_Press', 'w_Script'])
    expect((await page('POST', `${base.path}/press`, { workflow, records: ['r_ada'] })).status).toBe(200)
  expect((await agent()).status).toBe(200)
  await program.kill()
  await program.again()
  const texts = ['Asked Grace', 'Deal 2', 'Deal 3', 'Hi Ada', 'Hook Alan', 'Pressed Ada']
  await expect.poll(() => base.texts('t_log')).toEqual(texts)
  await expect.poll(async () => (await base.runs()).map(({ waiting }) => waiting)).toEqual(texts.map(() => 0))
  const runs = (await base.runs()).map(({ workflow, problem }) => `${workflow} ${problem}`)
  expect(runs.toSorted()).toEqual(
    ['w_Deal null', 'w_Deal null', 'w_Form null', 'w_Hook null', 'w_Press null', 'w_Script null'].toSorted(),
  )
  // Both messages arrived, and one that was on its way came again under its key.
  const got = far.got.filter(({ url }) => url === '/deal')
  expect(new Set(got.map(({ body }) => body))).toEqual(new Set(['2', '3']))
  expect(new Set(got.map(({ headers }) => headers['idempotency-key'])).size).toBe(2)
})

test('what a change sets off is done once if the program is killed after the change and before the run', async () => {
  // How long all of it takes on this computer says when it is in the middle.
  const first = await newBase(page)
  await first.edit(...greeting.setUp)
  const began = performance.now()
  await first.edit(greeting.comes)
  let wait = (performance.now() - began) / 2
  expect(await first.runs()).toHaveLength(greeting.workflows)
  for (let round = 0; ; round++) {
    const base = await newBase(page)
    await base.edit(...greeting.setUp)
    const revision = await base.revision(),
      answer = base.edit(greeting.comes).catch(() => undefined)
    await sleep(wait)
    await program.kill()
    await answer
    const runs = (await program.rows('SELECT id FROM runs WHERE base = $1', [base.id])).length,
      changes = (await program.rows('SELECT id FROM changes WHERE base = $1', [base.id])).length
    if (changes === revision || runs === greeting.workflows) {
      // It was too early or too late to see anything.
      expect(round).toBeLessThan(6)
      wait *= changes === revision ? 1.4 : 0.6
      await program.again()
      continue
    }
    // At every moment each run is over or still waits.
    const waiting = await program.rows('SELECT id FROM script_runs WHERE base = $1', [base.id])
    expect(waiting).toHaveLength(greeting.workflows - runs)
    await program.again()
    await expect.poll(async () => (await base.runs()).length, { timeout: 60_000 }).toBe(greeting.workflows)
    expect((await base.runs()).filter(({ problem }) => problem !== null)).toEqual([])
    expect(await base.revision()).toBe(changes + waiting.length)
    expect(await base.texts('t_log')).toHaveLength(greeting.workflows * greeting.people)
    expect(await base.texts()).toHaveLength(1 + greeting.people)
    // Nothing of it comes again at the next start or with the next change.
    expect((await program.stop()).code).toBe(0)
    expect(await program.rows('SELECT id FROM script_runs WHERE base = $1', [base.id])).toEqual([])
    await program.again()
    await base.edit(addPerson('Alan'))
    expect(await base.texts('t_log')).toHaveLength(greeting.workflows * (greeting.people + 1))
    return
  }
})

test('a schedule that was missed runs once after a kill, and one that ran does not run again', async () => {
  const base = await newBase(page),
    [tomorrow, later] = [1, 3].map((days) => new Date(Date.now() + days * day).toISOString().slice(0, 10)),
    clock = { at: '12:00', zone: 'UTC' },
    // Not in the next minutes, so that none of them is due while this goes on.
    past = (new Date().getUTCMinutes() + 30) % 60
  /** Starts it at so many minutes after Often was due on the third day. */
  const againAt = (minutes: number) =>
    program.again(Date.parse(`${later}T13:00:00Z`) + (past + minutes) * minute - Date.now())
  await base.edit(
    flow('Often', 'schedule', [log('Often')], { schedule: { every: 'hour', minute: past, zone: 'UTC' } }),
    flow('Daily', 'schedule', [log('Daily')], { schedule: { every: 'day', ...clock } }),
    flow('Once', 'schedule', [log('Once')], { schedule: { every: 'once', date: tomorrow, ...clock } }),
  )
  await program.kill()
  expect((await program.rows('SELECT workflow FROM schedules WHERE base = $1', [base.id])).length).toBe(3)
  // Three days later: Often was missed some seventy times, and Daily at least twice.
  await againAt(1)
  await expect.poll(() => base.texts('t_log')).toEqual(['Daily', 'Often', 'Once'])
  await program.kill()
  await againAt(5)
  await base.edit(setDeal(2))
  expect(await base.texts('t_log')).toEqual(['Daily', 'Often', 'Once'])
  expect((await program.stop()).code).toBe(0)
  await againAt(61)
  await expect.poll(async () => (await base.texts('t_log')).filter((text) => text === 'Often')).toHaveLength(2)
  expect((await base.runs()).filter(({ workflow }) => workflow === 'w_Once')).toHaveLength(1)
  expect(await base.runs()).toHaveLength((await base.texts('t_log')).length)
  await program.stop()
  await program.again()
})

test('a run with a script that never comes to its end is given up after three starts', async () => {
  const here = await company(),
    base = await newBase(here.page('ann'))
  await base.edit(flow('Slow', 'pressed', [{ ...script, code: 'while (true) {}' }, log('Never')]))
  void here
    .page('ann')('POST', `${base.path}/press`, { workflow: 'w_Slow', records: ['r_ada'] })
    .catch(() => undefined)
  const tries = async () => Number((await here.database.all('SELECT tries FROM script_runs'))[0]?.tries ?? 0)
  // Each start counts, also when the server is ended as it should be. A script has a second.
  for (let round = 0; round < 50 && (await tries()) < 3; round++) {
    await here.clock.pass(0)
    await sleep(20)
    await here.stop()
    await here.start()
  }
  await here.clock.pass(0)
  await expect
    .poll(async () => (await base.runs())[0])
    .toMatchObject({
      workflow: 'w_Slow',
      problem: 'The server stopped each time while this ran',
    })
  expect(await base.runs()).toHaveLength(1)
  expect(await base.texts('t_log')).toEqual([])
})
