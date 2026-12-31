/** What becomes of messages that wait while something else changes. That they are tried again is in workflows.test.ts. */
import { expect, test } from 'vitest'
import { addPerson, company, day, minute, newBase, posts, type Reaction, receiver, second, setDeal } from './support.ts'

async function studio(reactions: Readonly<Record<string, readonly Reaction[]>> = {}) {
  const far = await receiver(({ url }) => reactions[url]?.[far.got.filter((one) => one.url === url).length] ?? 200),
    here = await company({ sendTo: [far.host] }),
    ann = here.page('ann'),
    base = await newBase(ann)
  return {
    ...{ here, far, ann, base },
    to: (path: string) => `http://${far.host}${path}`,
    press: async (workflow: string, records = ['r_ada'], of = base) => {
      const { status, body } = await ann('POST', `${of.path}/press`, { workflow, records })
      if (status !== 200) throw new Error(body.message)
    },
    urls: () => far.got.map(({ url }) => url),
    /** The newest run. */
    run: async (of = base) => (await of.runs())[0],
  }
}

test('a message that is on its way when its workflow is turned off arrives, and one that waits does not', async () => {
  const { here, far, base, to, press, run } = await studio({ '/on-its-way': ['waits'], '/waits': [500] })
  await base.edit(posts('A', to('/on-its-way')), posts('B', to('/waits')))
  await press('w_A')
  await press('w_B')
  await expect.poll(async () => (await run())?.steps[0].again).toBeDefined()
  await base.edit(
    { edit: 'changeWorkflow', workflow: 'A', on: false },
    { edit: 'changeWorkflow', workflow: 'B', on: false },
  )
  far.release()
  await expect.poll(async () => (await base.runs())[1]).toMatchObject({ workflow: 'w_A', waiting: 0, problem: null })
  await here.clock.pass(minute)
  const problem = 'The workflow was turned off before this was sent'
  await expect.poll(() => run()).toMatchObject({ workflow: 'w_B', waiting: 0, problem })
  // Turned on again it does not come back, not even the next day.
  await base.edit({ edit: 'changeWorkflow', workflow: 'B', on: true })
  await here.clock.pass(day)
  expect(far.got).toHaveLength(2)
})

test('a workflow that is off for a while, between two tries, loses nothing', async () => {
  const { here, far, base, to, press, run } = await studio({ '/x': [500] })
  await base.edit(posts('A', to('/x')))
  await press('w_A')
  await expect.poll(async () => (await run())?.steps[0].again).toBeDefined()
  await base.edit({ edit: 'changeWorkflow', workflow: 'A', on: false })
  await here.clock.pass(5 * second)
  await base.edit({ edit: 'changeWorkflow', workflow: 'A', on: true })
  await here.clock.pass(5 * second)
  await expect.poll(() => run()).toMatchObject({ waiting: 0, problem: null })
  expect(new Set(far.got.map(({ headers }) => headers['idempotency-key'])).size).toBe(1)
  expect(far.got).toHaveLength(2)
})

test('messages and reports of a deleted base wait, also over a restart, and go out once it is back', async () => {
  const { here, far, ann, base, to, press, run } = await studio({ '/x': [500], '/hook': [500] }),
    program = here.program(here.key('ann'))
  expect((await program('POST', `${base.v1}/change-webhooks`, { address: to('/hook') })).status).toBe(200)
  await base.edit(posts('A', to('/x')))
  await base.edit(setDeal(2))
  await press('w_A')
  await here.clock.pass(0)
  await expect.poll(() => far.got).toHaveLength(2)
  await expect.poll(async () => (await run())?.steps[0].again).toBeDefined()
  const hooks = async () => (await program('GET', `${base.v1}/change-webhooks`)).body.hooks[0]
  await expect.poll(async () => (await hooks()).problem).toBeDefined()
  expect((await ann('DELETE', base.path)).status).toBe(200)
  await here.clock.pass(minute)
  await here.stop()
  await here.start()
  await here.clock.pass(minute)
  expect(far.got).toHaveLength(2)
  expect((await ann('POST', `${base.path}/bring-back`)).status).toBe(200)
  // It is looked at again when something is due, and at the latest when the clock is looked at.
  await here.clock.pass(10 * minute)
  await expect.poll(() => far.got).toHaveLength(4)
  await expect.poll(() => run()).toMatchObject({ waiting: 0, problem: null })
  await expect.poll(hooks).toMatchObject({ waiting: 0 })
  const key = (url: string, header: string) =>
    new Set(far.got.filter((one) => one.url === url).map(({ headers }) => headers[header])).size
  expect([key('/x', 'idempotency-key'), key('/hook', 'webhook-id')]).toEqual([1, 1])
})

test('a slow host holds up its own base after two messages, and no other base', async () => {
  const { far, ann, base, to, press, run, urls } = await studio({ '/slow': ['waits', 'waits', 'waits'] }),
    other = await newBase(ann)
  await base.edit(
    posts('Slow', to('/slow')),
    posts('Fast', to('/fast')),
    addPerson('Bo', 'r_bo'),
    addPerson('Cy', 'r_cy'),
  )
  await other.edit(posts('Fast', to('/other')))
  await press('w_Slow', ['r_ada', 'r_bo', 'r_cy'])
  await expect.poll(far.waiting).toBe(2)
  await press('w_Fast')
  await press('w_Fast', ['r_ada'], other)
  await expect.poll(async () => (await run(other))?.waiting).toBe(0)
  // Today at most two are on their way for one base, whatever their hosts are, so its own fast one waits.
  expect(urls()).toEqual(['/slow', '/slow', '/other'])
  far.release()
  await expect.poll(urls).toContain('/fast')
  await expect.poll(far.waiting).toBe(1)
  far.release()
  await expect.poll(async () => (await base.runs()).map(({ waiting }) => waiting)).toEqual([0, 0])
  expect(urls().toSorted()).toEqual(['/fast', '/other', '/slow', '/slow', '/slow'])
})

test('one slow hook does not hold up another of the same base, and one that is removed gets nothing more', async () => {
  const { here, far, base, to, urls } = await studio({ '/slow': ['waits'] }),
    program = here.program(here.key('ann')),
    hook = async (path: string): Promise<string> =>
      (await program('POST', `${base.v1}/change-webhooks`, { address: to(path) })).body.hook
  const slow = await hook('/slow')
  await hook('/fast')
  for (const deal of [2, 3, 4]) await base.edit(setDeal(deal))
  await here.clock.pass(0)
  await expect.poll(urls).toHaveLength(4)
  expect(urls().toSorted()).toEqual(['/fast', '/fast', '/fast', '/slow'])
  const deals = far.got
    .filter(({ url }) => url === '/fast')
    .map(({ body }) => JSON.parse(body).changes[0].values.Deal as number)
  expect(deals).toEqual([2, 3, 4])
  await program('POST', `${base.v1}/change-webhooks/remove`, { hook: slow })
  far.release()
  await here.clock.pass(day)
  expect(urls()).toHaveLength(4)
})
