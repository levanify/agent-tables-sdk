/** The line on which an open page hears what others do: every change once and in order, also after it was cut. */
import { expect, test } from 'vitest'
import { addPerson, company, listenTo, newBase, Program, sent, setDeal } from './support.ts'

async function studio(settings: Parameters<typeof company>[0] = {}) {
  const here = await company(settings),
    base = await newBase(here.page('ann'))
  const line = async (name: string, after: number, headers: Record<string, string> = {}) =>
    listenTo(
      await here.fetch(`${base.path}/live?after=${after}`, { headers: { Cookie: here.cookie(name), ...headers } }),
    )
  return { here, base, line }
}
const upTo = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, at) => first + at)
const range = (length: number) => Array.from({ length }, (_, at) => at)

test('several pages hear every change once and in order, whoever makes it and whenever they came', async () => {
  const { here, base, line } = await studio()
  await here.share(base.id, 'ben', 'editor')
  const program = here.program(here.key('ann')),
    before = await base.revision(),
    early = [await line('ann', before), await line('ann', 0), await line('ben', before)]
  const add = async (at: number): Promise<number> => {
    if (at % 3 !== 0) {
      const edits = [addPerson(`Page ${at}`)],
        ask = here.page(at % 3 === 1 ? 'ann' : 'ben')
      return (await ask('POST', `${base.path}/changes`, sent(`change-${at}-1234`, before, edits))).status
    }
    const asked = { revision: before, says: 'Add', edits: [addPerson(`Agent ${at}`)] }
    return (await program('POST', `${base.v1}/edits`, asked)).status
  }
  const half = Promise.all(range(12).map(add)),
    // They come in the middle of it, and say what they have.
    middle = await Promise.all([line('ann', before), line('ben', before), line('ben', 0)])
  const statuses = [...(await half), ...(await Promise.all(range(12).map((at) => add(at + 12))))]
  expect(new Set(statuses)).toEqual(new Set([200]))
  const last = before + 24,
    lines = [...early, ...middle],
    firsts = [before + 1, 1, before + 1, before + 1, before + 1, 1]
  await expect.poll(() => lines.map(({ revisions }) => revisions().at(-1))).toEqual(lines.map(() => last))
  expect(lines.map(({ revisions }) => revisions())).toEqual(firsts.map((first) => upTo(first, last)))
  for (const { heard } of lines) {
    // The first says what the base is, and the ID of a change is where a browser goes on from.
    expect(heard[0]?.kind).toBe('base')
    for (const { kind, id, data } of heard)
      expect(id).toBe(kind === 'changed' ? String(data.change.revision) : undefined)
  }
  // What they heard is what is in the base.
  const added = lines[1]?.heard.flatMap(({ kind, data }) =>
    kind === 'changed'
      ? data.change.puts.flatMap(
          (put: { after: { values?: { f_name?: string } } | null }) => put.after?.values?.f_name ?? [],
        )
      : [],
  )
  expect(added?.toSorted()).toEqual(await base.texts())
})

test('a page that is cut off again and again goes on from the last change that it had', async () => {
  const { here, base, line } = await studio(),
    before = await base.revision(),
    ann = here.page('ann'),
    heard: number[] = []
  const work = Promise.all(
    range(30).map((at) =>
      ann('POST', `${base.path}/changes`, sent(`change-${at}-1234`, before, [addPerson(`P ${at}`)])),
    ),
  )
  while ((heard.at(-1) ?? 0) < before + 30) {
    // A browser says it in a header, which counts more than the address that it asked first.
    const one = await line('ann', 0, { 'Last-Event-ID': String(heard.at(-1) ?? before) })
    await expect.poll(() => one.revisions().length, { interval: 1 }).toBeGreaterThan(0)
    await one.leave()
    heard.push(...one.revisions())
  }
  await work
  expect(heard).toEqual(upTo(before + 1, before + 30))
})

test('a page has to begin again after a change that it may not see as it was, and hears the rest from there', async () => {
  const { here, base, line } = await studio()
  await here.share(base.id, 'ben', 'editor')
  const before = await base.revision()
  await base.edit({ edit: 'addView', table: 'People', name: 'Only mine', personal: true })
  await base.edit(setDeal(2))
  const [ben, ann] = [await line('ben', before), await line('ann', before)]
  await base.edit(setDeal(3))
  await expect.poll(() => ben.revisions()).toEqual([before + 3])
  // One event stands for all that he missed, and its ID is where he goes on from.
  expect(ben.heard.filter(({ kind }) => kind === 'anew')).toEqual([
    { kind: 'anew', id: String(before + 2), data: { kind: 'anew', revision: before + 2 } },
  ])
  expect(ben.kinds().indexOf('anew')).toBeLessThan(ben.kinds().indexOf('changed'))
  await expect.poll(() => ann.revisions()).toEqual(upTo(before + 1, before + 3))
  expect(ann.kinds()).not.toContain('anew')
  // And with nothing missed there is nothing to begin again for.
  const later = await line('ben', before + 3)
  await base.edit(setDeal(4))
  await expect.poll(() => later.revisions()).toEqual([before + 4])
  expect(later.kinds()).not.toContain('anew')
})

test('a page that says it is further than the base hears what comes next', async () => {
  const { base, line } = await studio(),
    ahead = await line('ann', 1_000)
  const { revision } = await base.edit(setDeal(2))
  await expect.poll(() => ahead.revisions()).toEqual([revision])
})

test('whoever loses the base is told so and hears nothing more, and the others go on', async () => {
  const { here, base, line } = await studio({ checkEvery: 50 })
  await here.share(base.id, 'ben', 'editor')
  await here.share(base.id, 'cy', 'viewer')
  const revision = await base.revision(),
    [ann, ben, cy] = [await line('ann', revision), await line('ben', revision), await line('cy', revision)]
  await base.edit(setDeal(2))
  await here.share(base.id, 'ben', null)
  await base.edit(setDeal(3))
  expect(await ben.ended).toBe('ended')
  expect(ben.heard.at(-1)?.data).toEqual({ kind: 'closed', why: 'no_access' })
  expect(ben.revisions()).toEqual([revision + 1])
  // Cy leaves the organization, which this server hears of only when it asks.
  here.team.people.leave(here.enter('cy').id, here.team.home)
  expect(await cy.ended).toBe('ended')
  expect(cy.heard.at(-1)?.data).toEqual({ kind: 'closed', why: 'no_access' })
  await base.edit(setDeal(4))
  await expect.poll(() => ann.revisions()).toEqual(upTo(revision + 1, revision + 3))
  expect(cy.revisions()).toEqual([revision + 1, revision + 2])
  // Coming back says the same once, and ends.
  const again = await line('ben', revision)
  expect(await again.ended).toBe('ended')
  expect(again.heard.map(({ data }) => data)).toEqual([{ kind: 'closed', why: 'no_access' }])
  // And with the base itself all lines end.
  expect((await here.page('ann')('DELETE', base.path)).status).toBe(200)
  expect(await ann.ended).toBe('ended')
  expect(ann.heard.at(-1)?.data).toEqual({ kind: 'closed', why: 'deleted' })
})

test('signing out ends all lines of that browser', async () => {
  const { here, base, line } = await studio()
  await here.share(base.id, 'ben', 'editor')
  const lines = [await line('ann', 0), await line('ann', 0)],
    ben = await line('ben', 0)
  for (const { kinds } of lines) await expect.poll(kinds).toContain('people')
  await here.fetch('/access/signout', {
    ...{ method: 'POST', redirect: 'manual' },
    headers: { Cookie: here.cookie('ann'), Origin: 'http://localhost:4500' },
  })
  for (const { ended, heard } of lines) {
    expect(await ended).toBe('ended')
    expect(heard.at(-1)?.data).toEqual({ kind: 'closed', why: 'signed_out' })
  }
  expect(ben.isOver()).toBe(false)
})

test('a page goes on where it was after the server ended or was killed', async () => {
  const program = await Program.start(),
    base = await newBase(program.page.bind(program)),
    before = await base.revision(),
    heard: number[] = []
  const line = async () =>
    listenTo(
      await program.fetch(`${base.path}/live?after=${before}`, {
        headers: { Cookie: program.cookie, ...(heard.length > 0 && { 'Last-Event-ID': String(heard.at(-1)) }) },
      }),
    )
  for (const end of ['stop', 'kill'] as const) {
    const one = await line()
    await base.edit(setDeal(2))
    await base.edit(setDeal(3))
    await expect.poll(() => one.revisions().at(-1)).toBe(await base.revision())
    // Made while nobody tells this page any more: it left before the server did.
    const missed = await line()
    await missed.leave()
    const last = await base.edit(setDeal(4))
    await program[end]()
    // The connection ends with the server, and nothing says that the page should give up.
    await one.ended
    expect(one.isOver()).toBe(true)
    expect(one.kinds()).not.toContain('closed')
    heard.push(...one.revisions())
    expect(heard.at(-1)).toBeLessThanOrEqual(last.revision)
    await program.again()
  }
  const { revision } = await base.edit(setDeal(5)),
    end = await line()
  await expect.poll(() => end.revisions().at(-1)).toBe(revision)
  expect([...heard, ...end.revisions()]).toEqual(upTo(before + 1, revision))
})
