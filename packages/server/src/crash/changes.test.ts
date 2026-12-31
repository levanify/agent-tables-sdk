/** A change that is sent again happens once, and one that is refused leaves nothing behind. */
import { expect, test } from 'vitest'
import { addPerson, company, connect, newBase, origin, sent, setDeal } from './support.ts'

/** A base of Ann, and an agent of hers over HTTP and over MCP. */
async function studio() {
  const here = await company(),
    ann = here.page('ann'),
    base = await newBase(ann),
    key = here.key('ann')
  return { here, ann, base, program: here.program(key), tool: await connect(here.fetch, origin, key) }
}
const history = async ({ ann, base }: Awaited<ReturnType<typeof studio>>) =>
  (await ann('GET', `${base.path}/history`)).body.changes.length as number

test('a page that sends a change again gets the first answer, also once others have gone on', async () => {
  const { ann, base } = await studio(),
    revision = await base.revision(),
    change = sent('change-1234', revision, [addPerson('Grace')])
  const first = await ann('POST', `${base.path}/changes`, change)
  expect(first.status).toBe(200)
  await base.edit(setDeal(2))
  expect(await ann('POST', `${base.path}/changes`, change)).toEqual(first)
  // It is its ID that counts, whatever the page thinks that the base is at.
  expect(await ann('POST', `${base.path}/changes`, { ...change, baseRevision: revision + 2 })).toEqual(first)
  expect(await base.texts()).toEqual(['Ada', 'Grace'])
  expect(await base.revision()).toBe(revision + 2)
})

test('today a page that uses an ID again for something else gets the first change, and the second is not made', async () => {
  const { ann, base } = await studio(),
    revision = await base.revision()
  const first = await ann('POST', `${base.path}/changes`, sent('change-1234', revision, [addPerson('Grace')])),
    second = await ann('POST', `${base.path}/changes`, sent('change-1234', revision + 1, [addPerson('Alan')]))
  expect(second).toEqual(first)
  expect(await base.texts()).toEqual(['Ada', 'Grace'])
})

test('an ID belongs to one person and one base', async () => {
  const { here, ann, base } = await studio(),
    other = await newBase(ann)
  await here.share(base.id, 'ben', 'editor')
  const revision = await base.revision()
  const answers = [
    await ann('POST', `${base.path}/changes`, sent('change-1234', revision, [addPerson('Grace')])),
    await here.page('ben')('POST', `${base.path}/changes`, sent('change-1234', revision + 1, [addPerson('Alan')])),
    await ann('POST', `${other.path}/changes`, sent('change-1234', revision, [addPerson('Mary')])),
  ]
  expect(answers.map(({ status }) => status)).toEqual([200, 200, 200])
  expect(await base.texts()).toEqual(['Ada', 'Alan', 'Grace'])
  expect(await other.texts()).toEqual(['Ada', 'Mary'])
})

test('an agent may use a simple ID again for something else, and sends the same again over HTTP or MCP', async () => {
  const { base, program, tool } = await studio(),
    revision = await base.revision()
  const add = (name: string, more: object = {}) => ({
    ...{ base: base.id, revision, says: 'Add', changeId: 'add-1', edits: [addPerson(name)] },
    ...more,
  })
  const overHttp = async (asked: object) => {
    const { base: _, ...rest } = asked as { readonly base: string }
    return (await program('POST', `${base.v1}/edits`, rest)).body
  }
  const grace = await tool('edit_base', add('Grace')),
    alan = await tool('edit_base', add('Alan'))
  expect([grace.revision, alan.revision]).toEqual([revision + 1, revision + 2])
  expect(await tool('edit_base', add('Grace'))).toEqual(grace)
  expect(await overHttp(add('Grace'))).toEqual(grace)
  // After it read the base again it sends the same on top of the newer revision.
  expect(await overHttp(add('Alan', { revision: revision + 2 }))).toEqual(alan)
  expect(await tool('edit_base', Object.fromEntries(Object.entries(add('Alan')).reverse()))).toEqual(alan)
  expect(await base.texts()).toEqual(['Ada', 'Alan', 'Grace'])
  // What it says of it is part of what it asks, so in other words it is another change.
  expect((await tool('edit_base', add('Grace', { says: 'Add Grace' }))).revision).toBe(revision + 3)
  expect(await base.texts()).toEqual(['Ada', 'Alan', 'Grace', 'Grace'])
})

test('without an ID the same is done again', async () => {
  const { base, program } = await studio(),
    asked = { revision: await base.revision(), says: 'Add', edits: [addPerson('Grace')] }
  const first = await program('POST', `${base.v1}/edits`, asked),
    second = await program('POST', `${base.v1}/edits`, asked)
  expect([first.status, second.status]).toEqual([200, 200])
  expect(second.body.change).not.toBe(first.body.change)
  expect(await base.texts()).toEqual(['Ada', 'Grace', 'Grace'])
})

test('the same at the same moment happens once, over HTTP and MCP together', async () => {
  const { ann, base, program, tool } = await studio(),
    revision = await base.revision(),
    asked = { revision, says: 'Add', changeId: 'add-1', edits: [addPerson('Grace')] },
    keyed = { revision, says: 'Add', operationKey: 'one', edits: [addPerson('Alan')] },
    file = { name: 'Cups', csv: 'Cup\nBlue\n', changeId: 'csv-1' }
  const four = async (path: string, name: string, input: object) => {
    const http = async () => (await program('POST', `${base.v1}/${path}`, input)).body,
      mcp = () => tool(name, { base: base.id, ...input })
    const [first, ...others] = await Promise.all([http(), mcp(), http(), mcp()])
    for (const other of others) expect(other).toEqual(first)
    expect(first.refused).toBeUndefined()
    return first
  }
  await Promise.all([
    four('edits', 'edit_base', asked),
    four('edits', 'edit_base', keyed),
    four('import', 'import_csv', file),
  ])
  expect(await base.texts()).toEqual(['Ada', 'Alan', 'Grace'])
  expect(await base.revision()).toBe(revision + 3)
  expect(Object.values((await base.read()).base.tables)).toHaveLength(3)
  // The same with an undo, which would be refused the second time.
  const { id: undoes } = await base.edit(setDeal(2))
  const undone = await Promise.all(
    [1, 2, 3].map(() => ann('POST', `${base.path}/undo`, { changeId: 'undo-1234', session: 'session-1', undoes })),
  )
  expect(new Set(undone.map(({ body }) => body.change?.id)).size).toBe(1)
  expect(undone.map(({ status }) => status)).toEqual([200, 200, 200])
  expect(await base.deal()).toBe(1)
  expect(await base.revision()).toBe(revision + 5)
})

test('an undo with an ID that was used is a new one, and the same undo gives the first answer', async () => {
  const { base, program, tool } = await studio(),
    revision = await base.revision()
  const made: string[] = []
  for (const name of ['Grace', 'Alan'])
    made.push(
      (await program('POST', `${base.v1}/edits`, { revision, says: name, edits: [addPerson(name)] })).body.change,
    )
  const undo = (change: string | undefined) => tool('undo_change', { base: base.id, change, changeId: 'undo-1' })
  const [grace, alan] = [await undo(made[0]), await undo(made[1])]
  expect([grace.revision, alan.revision]).toEqual([revision + 3, revision + 4])
  expect(await base.texts()).toEqual(['Ada'])
  expect(await undo(made[0])).toEqual(grace)
  // Another ID asks for the same once more, and there is nothing left to take back.
  const again = await program('POST', `${base.v1}/undo`, { change: made[0], changeId: 'undo-2' })
  expect(again.body.refused).toBe('changed_since')
  // An undo can be undone, with the same simple ID.
  await undo(grace.change)
  expect(await base.texts()).toEqual(['Ada', 'Grace'])
  expect(await base.revision()).toBe(revision + 5)
})

test('a key of an operation is for one content, and a refused one is free again', async () => {
  const { base, program } = await studio(),
    revision = await base.revision()
  const send = (operationKey: string, name: string, on = revision) =>
    program('POST', `${base.v1}/edits`, { revision: on, says: 'Add', operationKey, edits: [addPerson(name, 'r_new')] })
  const first = await send('one', 'Grace')
  expect(first.status).toBe(200)
  expect(await send('one', 'Grace')).toEqual(first)
  expect((await send('one', 'Alan')).body).toMatchObject({ refused: 'changed_since' })
  // Here the revision is a part of it, other than with a changeId.
  expect((await send('one', 'Grace', revision + 1)).status).toBe(409)
  // There is a record with this ID already. The key was not used up by that.
  expect((await send('two', 'Alan', revision + 1)).status).toBeGreaterThanOrEqual(400)
  expect((await program('GET', `${base.v1}/outcome?operationKey=two`)).status).toBe(404)
  await base.edit({ edit: 'deleteRecords', table: 'People', records: ['r_new'] })
  expect((await send('two', 'Alan', revision + 2)).status).toBe(200)
  expect(await base.texts()).toEqual(['Ada', 'Alan'])
})

test('on an older revision an edit goes through where nobody else changed that, and is refused where they did', async () => {
  const { here, base, ann } = await studio()
  await here.share(base.id, 'ben', 'editor')
  const ben = here.page('ben'),
    revision = await base.revision()
  expect(
    (await ben('POST', `${base.path}/changes`, sent('bens-change', revision, [setDeal(7)], 'session-of-ben'))).status,
  ).toBe(200)
  const late = await ann('POST', `${base.path}/changes`, sent('late-change', revision, [setDeal(9)], 'another-session'))
  expect(late).toMatchObject({ status: 409, body: { refused: 'changed_since' } })
  expect(await base.deal()).toBe(7)
  const elsewhere = sent('other-change', revision, [addPerson('Grace')], 'another-session')
  expect((await ann('POST', `${base.path}/changes`, elsewhere)).status).toBe(200)
  // The refused one is not remembered: with the same ID it goes through on what is there now.
  const again = sent('late-change', await base.revision(), [setDeal(9)], 'another-session')
  expect((await ann('POST', `${base.path}/changes`, again)).status).toBe(200)
  expect(await base.deal()).toBe(9)
})

test('a batch with one wrong edit leaves nothing behind', async () => {
  const studied = await studio(),
    { here, ann, base, program, tool } = studied,
    [revision, whole, changes] = [await base.revision(), await base.read(), await history(studied)]
  const good = [
    { edit: 'addTable', name: 'Cups', fields: [{ name: 'Cup', kind: 'text' }] },
    addPerson('Grace'),
    { edit: 'addComment', table: 'People', record: 'r_ada', text: 'Call her' },
  ]
  const wrong = [...good, { edit: 'setValues', table: 'People', records: [{ id: 'r_nobody', values: { Deal: 1 } }] }]
  expect((await ann('POST', `${base.path}/changes`, sent('change-1234', revision, wrong))).status).toBe(404)
  const asked = { revision, says: 'Add', changeId: 'add-1', edits: wrong }
  expect((await program('POST', `${base.v1}/edits`, asked)).status).toBe(404)
  expect((await tool('edit_base', { base: base.id, ...asked })).refused).toBe('not_there')
  expect(await base.read()).toEqual(whole)
  expect(await history(studied)).toBe(changes)
  // The very same IDs work with what is right.
  expect((await ann('POST', `${base.path}/changes`, sent('change-1234', revision, good))).status).toBe(200)
  await here.stop()
  const [counted] = await here.database.all('SELECT count(*)::int AS n FROM changes WHERE base = $1', [base.id])
  expect(counted?.n).toBe(changes + 1)
})

test('many different changes at the same moment are all made, one after another', async () => {
  const { ann, base, program, tool } = await studio(),
    revision = await base.revision(),
    names = Array.from({ length: 30 }, (_, at) => `Person ${String(at).padStart(2, '0')}`)
  const answers = await Promise.all(
    names.map(async (name, at): Promise<number> => {
      const edits = [addPerson(name)],
        asked = { revision, says: 'Add', changeId: 'add-1', edits }
      if (at % 3 === 0)
        return (await ann('POST', `${base.path}/changes`, sent(`change-${name}`, revision, edits))).body.change.revision
      if (at % 3 === 1) return (await program('POST', `${base.v1}/edits`, asked)).body.revision
      return (await tool('edit_base', { base: base.id, ...asked })).revision
    }),
  )
  expect(answers.toSorted((a, b) => a - b)).toEqual(names.map((_, at) => revision + 1 + at))
  expect(await base.texts()).toEqual(['Ada', ...names])
})
