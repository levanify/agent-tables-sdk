import { AccessError, type Billing } from '@agent-access/client'
import type { Pretender } from '@agent-access/client/testing'
import type { RawEdit } from '@agent-tables/engine'
import { afterEach, expect, test, vi } from 'vitest'
import { crew } from './crew.ts'
import type { Settings } from './index.ts'
import { serve } from './test-server.ts'

const origin = 'http://localhost:4500'
afterEach(() => {
  vi.restoreAllMocks()
})
type Answer = ReturnType<typeof JSON.parse>
let turn = 0

/** Ann has a base with an applicant in it, in a studio where Ben works too. */
async function setUp(more: Partial<Settings> = {}) {
  const team = crew(origin),
    { people, home } = team,
    ann = team.join('ann'),
    ben = team.join('ben')
  const { app } = await serve({ people, origin, ...more })
  const call = async (headers: Record<string, string>, method: string, path: string, body?: unknown) => {
    const response = await app.request(path, {
      method,
      headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const text = await response.text()
    return { status: response.status, body: (text.startsWith('{') ? JSON.parse(text) : text) as Answer }
  }
  const as = (who: Pretender, method: string, path: string, body?: unknown) =>
    call({ Cookie: who.cookie }, method, path, body)
  const agent = (token: string, method: string, path: string, body?: unknown) =>
    call({ Authorization: `Bearer ${token}` }, method, path, body)
  const base: string = (await as(ann, 'POST', '/api/bases', { title: 'Hiring' })).body.id,
    path = `/api/bases/${base}`
  const edit = async (who: Pretender, ...edits: readonly RawEdit[]) => {
    const { revision } = (await as(who, 'GET', path)).body
    const sent = { changeId: `change-${++turn}`, baseRevision: revision, session: 'the page', says: 'Test', edits }
    return as(who, 'POST', `${path}/changes`, sent)
  }
  const made = await edit(
    ann,
    {
      edit: 'addTable',
      id: 't_people',
      name: 'People',
      fields: [
        { id: 'f_name', name: 'Name', kind: 'text' },
        { id: 'f_who', name: 'Who', kind: 'person' },
      ],
    },
    { edit: 'addRecords', table: 'People', records: [{ id: 'r_ada', values: { Name: 'Ada' } }] },
    { edit: 'addForm', id: 'm_ask', table: 'People', name: 'Apply', open: false, questions: [{ field: 'Name' }] },
  )
  expect(made.status).toBe(200)
  const share = (principal: string, role: string | null, by = ann) =>
    team.shareWith(app, by.cookie, base, principal, role)
  const reads = async (who: Pretender) => (await as(who, 'GET', path)).status
  return { ...{ team, people, home, app, call, as, agent, ann, ben, base, path, edit, share, reads } }
}
/** All that is remembered about people is old after this. */
function aMinuteLater() {
  const now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now + 61_000)
}

test('a base is open to people, groups and organizations, and closed again when any of that ends', async () => {
  const { people, home, ann, ben, share, reads } = await setUp()
  expect(await reads(ben)).toBe(404)
  expect(await share(ben.in(home), 'viewer')).toBe(200)
  expect(await reads(ben)).toBe(200)
  expect(await share(ben.in(home), null)).toBe(200)
  expect(await reads(ben)).toBe(404)

  const cy = people.person('cy', home),
    hiring = people.group('Hiring', home, ben.id)
  expect(await share(hiring, 'editor')).toBe(200)
  expect([await reads(ben), await reads(cy)]).toEqual([200, 404])

  expect(await share(`organization:${home}`, 'viewer')).toBe(200)
  expect(await reads(cy)).toBe(200)
  people.leave(cy.id, home)
  expect(await reads(cy)).toBe(404)
  // Somebody new needs nobody to let them in.
  expect(await reads(people.person('dee', home))).toBe(200)
  expect(await reads(ann)).toBe(200)
})
test('the strongest of what lets somebody in counts, and only owners share', async () => {
  const { home, ann, ben, share, as, path, edit } = await setUp()
  await share(`organization:${home}`, 'viewer')
  await share(ben.in(home), 'editor')
  expect(
    (await edit(ben, { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: {} }] })).status,
  ).not.toBe(403)
  expect(await share(ben.in(home), 'owner', ben)).toBe(403)
  expect(await share(ann.in(home), null, ben)).toBe(403)
  const { shares } = (await as(ben, 'GET', `${path}/sharing`)).body
  expect(JSON.stringify(shares)).toContain('Everyone in Studio'.slice(-6))
})
test('somebody who may not do what they ask is still known in the base after it', async () => {
  const { people, home, ann, share, as, path } = await setUp()
  expect(await share(`organization:${home}`, 'viewer')).toBe(200)
  const known = async (id: string) =>
    (await as(ann, 'GET', `${path}/people`)).body.people.find((one: { id: string }) => one.id === id)
  expect(await known(ann.id)).toBeDefined()
  for (const [name, method, at, body] of [
    ['cy', 'DELETE', '', undefined],
    ['dee', 'PATCH', '', { title: 'Mine' }],
    ['eli', 'POST', '/form-passwords', { form: 'm_ask', password: 'open sesame' }],
    ['fay', 'POST', '/links', { table: 'People', view: 'All records' }],
    ['gus', 'POST', '/ai', { table: 'People', field: 'Name', records: ['r_ada'] }],
    ['hal', 'PATCH', '/syncs/People', { keeps: true }],
    ['liz', 'POST', '/syncs', { name: 'Stock', csv: { url: 'https://shop.example/stock.csv' } }],
    ['mia', 'PATCH', '/links/l_any', { csv: true }],
    ['ned', 'POST', '/ai/cancel', { table: 'People', field: 'Name' }],
    ['ida', 'POST', '/secrets', { host: 'example.com', name: 'X-Key', value: 'k' }],
    ['jan', 'POST', '/connections', { name: 'Chat', app: 'slack', address: 'https://hooks.slack.com/services/a' }],
    ['kim', 'POST', '/change-hooks/remove', { hook: 'l_1' }],
  ] as const) {
    const one = people.person(name, home)
    expect(await known(one.id)).toBeUndefined()
    expect((await as(one, method, `${path}${at}`, body)).status).toBe(403)
    expect(await known(one.id)).toEqual({ id: one.id, name })
  }
})
test('a base always keeps an owner, and is never open to everybody', async () => {
  const { home, ann, share, reads } = await setUp()
  expect(await share(ann.in(home), null)).not.toBe(200)
  expect(await share(ann.in(home), 'viewer')).not.toBe(200)
  expect(await reads(ann)).toBe(200)
  expect(await share('everyone', 'viewer')).not.toBe(200)
})
test('a new base belongs to an organization that its maker is in', async () => {
  const { people, home, as, ann, ben } = await setUp()
  const side = people.organization('Side'),
    foreign = people.organization('Foreign')
  people.join(ann.id, side)
  const make = (organization: string) => as(ann, 'POST', '/api/bases', { title: 'New', organization })
  expect((await make(foreign)).status).toBe(403)
  const { id } = (await make(side)).body
  // Ann leaves the studio, and keeps what is in the other one.
  people.leave(ann.id, home)
  const { bases } = (await as(ann, 'GET', '/api/bases')).body
  expect(bases.map((one: { id: string }) => one.id)).toEqual([id])
  expect((await as(ben, 'GET', `/api/bases/${id}`)).status).toBe(404)
})
test('records name the people behind a group, and those who are gone keep their name', async () => {
  const { people, home, ann, ben, share, as, path, edit } = await setUp()
  await share(people.group('Hiring', home, ben.id), 'editor')
  const given: RawEdit = { edit: 'setValues', table: 'People', records: [{ id: 'r_ada', values: { Who: 'ben' } }] }
  expect((await edit(ann, given)).status).toBe(200)
  people.leave(ben.id, home)
  aMinuteLater()
  expect((await as(ann, 'GET', `${path}/people`)).body.people).toContainEqual({ id: ben.id, name: 'ben', gone: true })
})

test('an agent has the bases of the organization it was allowed for, and no more than its person', async () => {
  const { people, home, ann, ben, agent, base, share } = await setUp()
  const side = people.organization('Side')
  people.join(ann.id, side)
  const there = async (token: string) => (await agent(token, 'GET', `/v1/bases/${base}`)).status
  expect(await there(people.allow(ann.id, { organization: home }))).toBe(200)
  expect(await there(people.allow(ann.id, { organization: side }))).toBe(404)
  expect(await there(people.allow(ann.id, { scopes: ['write'] }))).toBe(403)
  const bens = people.allow(ben.id)
  expect(await there(bens)).toBe(404)
  await share(ben.in(home), 'viewer')
  expect(await there(bens)).toBe(200)
  const sent = { revision: 1, says: 'Try', edits: [{ edit: 'deleteTable', table: 'People' }] }
  expect((await agent(bens, 'POST', `/v1/bases/${base}/edits`, sent)).status).toBe(403)
  people.disallow(bens)
  expect(await there(bens)).toBe(401)
})
test('nothing of the page works for an agent, so it cannot share', async () => {
  const { people, ann, agent, path } = await setUp()
  const token = people.allow(ann.id)
  for (const [method, end] of [
    ['GET', ''],
    ['GET', '/sharing'],
    ['POST', '/sharing'],
    ['DELETE', ''],
  ] as const)
    expect((await agent(token, method, `${path}${end}`)).status).toBe(401)
})

const open: RawEdit = { edit: 'changeForm', form: 'Apply', open: true }
const link = { table: 'People', view: 'All records' }
test('an agent opens nothing to the internet unless its person let it', async () => {
  const { people, ann, agent, base } = await setUp()
  const send = async (scopes: readonly ('read' | 'write' | 'publish')[], end: string, body: object) =>
    (await agent(people.allow(ann.id, { scopes }), 'POST', `/v1/bases/${base}/${end}`, body)).status
  const edits = { revision: 1, says: 'Open it', edits: [open] }
  expect(await send(['read', 'write'], 'links', link)).toBe(403)
  expect(await send(['read', 'write'], 'edits', edits)).toBe(403)
  expect(await send(['read', 'write', 'publish'], 'links', link)).toBe(200)
  expect(await send(['read', 'write', 'publish'], 'edits', edits)).toBe(200)
})
test('an organization that opens nothing to the internet has no open forms and links, old ones included', async () => {
  const { people, home, ann, as, call, base, path, edit } = await setUp()
  expect((await edit(ann, open)).status).toBe(200)
  const { address } = (await as(ann, 'POST', `${path}/links`, link)).body,
    token = /#view\/(.+)$/.exec(address)?.[1]
  const outside = async () => [
    (await call({}, 'GET', `/api/forms/${base}/m_ask`)).status,
    (await call({}, 'GET', `/api/views/${token}`)).status,
  ]
  expect(await outside()).toEqual([200, 200])
  people.setRules(home, { sharePublicly: false })
  aMinuteLater()
  expect(await outside()).toEqual([404, 404])
  expect((await as(ann, 'POST', `${path}/links`, link)).status).toBe(403)
  await edit(ann, { edit: 'changeForm', form: 'Apply', open: false })
  expect((await edit(ann, open)).status).toBe(403)
})

test('a page closes soon after its person has left, though nothing happens on the base', async () => {
  const { people, home, ben, share, app, path } = await setUp({ checkEvery: 20 })
  await share(ben.in(home), 'viewer')
  const response = await app.request(`${path}/live?after=0`, { headers: { Cookie: ben.cookie } })
  const reader = (response.body as ReadableStream<Uint8Array>).getReader()
  let heard = ''
  const done = (async () => {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      heard += new TextDecoder().decode(part.value)
    }
  })()
  await expect.poll(() => heard).not.toBe('')
  people.leave(ben.id, home)
  await done
  expect(heard).toContain('no_access')
})
test('while Agent Access is away, requests say so and nobody is let in', async () => {
  const { people, ann, as, path } = await setUp()
  people.away = true
  const reply = await as(ann, 'GET', path)
  expect(reply.status).toBeGreaterThanOrEqual(500)
  expect(reply.body.refused).toBe('upstream')
})

test('an answer of AI is paid by the organization of the base, and not asked for without credits', async () => {
  const ledger: string[] = [],
    team = crew(origin)
  let left = 1
  const credits: Billing = {
    reserve: async ({ organization, person, credits }) => {
      if (left < credits) throw new AccessError('no_credits', 'Studio has no credits left')
      left -= credits
      ledger.push(`${organization} ${person} holds ${credits}`)
      return { id: 'h_1', available: left }
    },
    settle: async ({ credits }) => {
      ledger.push(`pays ${credits}`)
      return { available: left }
    },
  }
  const ann = team.join('ann')
  let asked = 0
  const { app } = await serve({
    people: { ...team.people, credits },
    origin,
    aiCredits: 1,
    ai: async () => {
      asked++
      return { json: { value: 'Short' } }
    },
  })
  const send = async (method: string, path: string, body?: object): Promise<Answer> =>
    (
      await app.request(path, {
        method,
        headers: { Origin: origin, Cookie: ann.cookie, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    ).json()
  const { id } = await send('POST', '/api/bases', { title: 'Help desk' })
  await send('POST', `/api/bases/${id}/changes`, {
    ...{ changeId: 'the-first-change', baseRevision: 0, session: 'the page', says: 'Start' },
    edits: [
      {
        edit: 'addTable',
        name: 'Requests',
        fields: [
          { name: 'Text', kind: 'text' },
          { name: 'Sum', kind: 'text' },
        ],
      },
      { edit: 'addRecords', table: 'Requests', records: ['r_1', 'r_2'].map((id) => ({ id, values: { Text: id } })) },
      { edit: 'changeField', table: 'Requests', field: 'Sum', ai: { prompt: 'Sum up {Text}' } },
    ],
  })
  const run = (record: string) =>
    send('POST', `/api/bases/${id}/ai`, { table: 'Requests', field: 'Sum', records: [record] })
  await run('r_1')
  await expect.poll(() => ledger).toEqual([`${team.home} ${ann.id} holds 1`, 'pays 1'])
  await run('r_2')
  await expect
    .poll(async () => JSON.stringify(await send('GET', `/api/bases/${id}/ai`)))
    .toContain('Studio has no credits left')
  expect(asked).toBe(1)
})
