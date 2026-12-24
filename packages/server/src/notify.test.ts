import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HeldFile, InboxItem, RawEdit } from '@agent-tables/engine'
import { afterEach, expect, test, vi } from 'vitest'
import type { Clock } from './clock.ts'
import { createTables } from './index.ts'
import type { Mail } from './mail.ts'

const origin = 'http://localhost:4500',
  minute = 60_000
const closing: (() => void)[] = []
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const close of closing.splice(0).reverse()) close()
})
/** Time that stands still until a test moves it. */
class TestClock implements Clock {
  #now = Date.parse('2026-01-05T10:00:00Z')
  readonly #waiting = new Set<{ readonly at: number; readonly wake: () => void }>()
  readonly now = () => this.#now
  readonly after = (milliseconds: number, wake: () => void) => {
    const one = { at: this.#now + milliseconds, wake }
    this.#waiting.add(one)
    return () => void this.#waiting.delete(one)
  }
  async pass(milliseconds: number): Promise<void> {
    const end = this.#now + milliseconds
    for (;;) {
      const [next] = [...this.#waiting].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)
      if (next === undefined) break
      this.#waiting.delete(next)
      this.#now = Math.max(this.#now, next.at)
      next.wake()
      // Mail is sent beside everything else.
      await new Promise((done) => setTimeout(done))
    }
    this.#now = end
  }
}
type App = ReturnType<typeof createTables>['app']
/** What came back. The tests say what it should be. */
type Reply = { readonly status: number; readonly body: ReturnType<typeof JSON.parse> }
let turn = 0

class Person {
  app: App
  readonly #session = `session-${++turn}`
  cookie = ''
  key = ''
  id = ''
  constructor(app: App) {
    this.app = app
  }
  async send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
    const response = await this.app.request(path, {
      method,
      headers: {
        Origin: origin,
        ...(path.startsWith('/v1') ? { Authorization: `Bearer ${this.key}` } : { Cookie: this.cookie }),
        ...headers,
      },
      ...(body === undefined
        ? {}
        : { body: body instanceof Uint8Array ? new Blob([body.slice()]) : JSON.stringify(body) }),
    })
    this.cookie = response.headers.get('Set-Cookie')?.split(';')[0] ?? this.cookie
    return { status: response.status, body: await response.json() }
  }
  async signUp(name: string, invite?: string): Promise<this> {
    const asked = { name, email: `${name}@example.com`, password: 'long enough 1', invite }
    expect((await this.send('POST', '/api/sign-up', asked)).status).toBe(200)
    this.key = (await this.send('POST', '/api/keys', { name: 'Claude', edits: true })).body.key
    this.id = (await this.send('GET', '/api/me')).body.person.id
    return this
  }
  async edit(base: string, ...edits: readonly RawEdit[]): Promise<Reply> {
    const { revision } = (await this.send('GET', `/api/bases/${base}`)).body
    const sent = { changeId: `change-${++turn}`, baseRevision: revision, session: this.#session, says: 'Test', edits }
    return this.send('POST', `/api/bases/${base}/changes`, sent)
  }
  /** Edits, and fails the test if the server refuses. */
  async do(base: string, ...edits: readonly RawEdit[]): Promise<string> {
    const { status, body } = await this.edit(base, ...edits)
    expect(body.message).toBeUndefined()
    expect(status).toBe(200)
    return body.change.id
  }
  async agent(base: string, ...edits: readonly RawEdit[]): Promise<void> {
    const { revision } = (await this.send('GET', `/api/bases/${base}`)).body
    expect((await this.send('POST', `/v1/bases/${base}/edits`, { revision, says: 'Test', edits })).status).toBe(200)
  }
  undo(base: string, undoes: string): Promise<Reply> {
    const sent = { changeId: `undoing-${++turn}`, session: this.#session, undoes }
    return this.send('POST', `/api/bases/${base}/undo`, sent)
  }
  async upload(base: string, name: string, content = png): Promise<Reply> {
    return this.send('POST', `/api/bases/${base}/files`, content, { 'X-File-Name': name })
  }
  async file(base: string, name = 'photo.png'): Promise<HeldFile> {
    return (await this.upload(base, name)).body.file
  }
  watch(base: string, record: string, on = true): Promise<Reply> {
    return this.send('POST', `/api/bases/${base}/watch`, { table: 't_people', record, on })
  }
  async told(): Promise<readonly InboxItem[]> {
    return (await this.send('GET', '/api/inbox')).body.items
  }
  /** The lines this person has, oldest first, each as its kind, who and which record. */
  async lines(): Promise<readonly string[]> {
    return (await this.told()).map(({ kind, who, recordName }) => `${kind} ${who.join('+')} ${recordName}`).reverse()
  }
  /** What comes over the open line until it says nothing new. */
  async live(base: string) {
    const stop = new AbortController()
    closing.push(() => stop.abort())
    const response = await this.app.request(`/api/bases/${base}/live?after=1000`, {
      headers: { Cookie: this.cookie },
      signal: stop.signal,
    })
    const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader()
    if (reader === undefined) throw new Error('There is no line')
    let text = ''
    return async (kind: string): Promise<ReturnType<typeof JSON.parse>> => {
      for (;;) {
        const end = text.indexOf('\n\n')
        if (end < 0) {
          text += (await reader.read()).value ?? ''
          continue
        }
        const event = JSON.parse(/^data: (.*)$/m.exec(text.slice(0, end))?.[1] ?? '{}')
        text = text.slice(end + 2)
        if (event.kind === kind) return event
      }
    }
  }
}
const png = Uint8Array.from('\x89PNG\r\n\x1A\n\0\0\0\rIHDR\0\0\0\x02\0\0\0\x03', (one) => one.charCodeAt(0))
const comment = (text: string, parts: object = {}): RawEdit => ({
  ...{ edit: 'addComment', table: 'People', record: 'r_ada', text },
  ...parts,
})
const set = (id: string, values: object): RawEdit => ({ edit: 'setValues', table: 'People', records: [{ id, values }] })

/** Ann owns a base in which she made Ada and Bob. Ben and Cy are in it too. */
async function shared({ role = 'editor', mail }: { role?: string; mail?: Mail } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'agent-tables-'))
  closing.push(() => rmSync(folder, { recursive: true }))
  const clock = new TestClock(),
    open = () =>
      createTables({ database: join(folder, 'test.db'), origin, clock, ...(mail === undefined ? {} : { mail }) })
  let tables = open()
  closing.push(() => tables.close())
  const ann = await new Person(tables.app).signUp('ann')
  const newBase = async (title: string): Promise<string> => (await ann.send('POST', '/api/bases', { title })).body.id
  const base = await newBase('Sales')
  const join_ = async (name: string) => {
    const asked = { email: `${name}@example.com`, role },
      { invite } = (await ann.send('POST', `/api/bases/${base}/members`, asked)).body
    return new Person(tables.app).signUp(name, new URL(invite).searchParams.get('invite') ?? '')
  }
  const ben = await join_('ben'),
    cy = await join_('cy')
  await ann.do(
    base,
    {
      edit: 'addTable',
      id: 't_people',
      name: 'People',
      fields: [
        { id: 'f_name', name: 'Name', kind: 'text' },
        { id: 'f_stage', name: 'Stage', kind: 'choice', options: ['Lead', 'Customer'] },
        { id: 'f_deal', name: 'Deal', kind: 'number' },
        { id: 'f_owner', name: 'Owner', kind: 'person', many: true },
        { id: 'f_files', name: 'Papers', kind: 'files' },
      ],
    },
    {
      edit: 'addRecords',
      table: 'People',
      records: ['Ada', 'Bob', 'Cleo', 'Dan', 'Eve'].map((Name) => ({
        id: `r_${Name.toLowerCase()}`,
        values: { Name },
      })),
    },
  )
  const restart = () => {
    tables.close()
    tables = open()
    for (const person of [ann, ben, cy]) person.app = tables.app
  }
  const commentsOn = async (record = 'r_ada', who = ann) =>
    (await who.send('GET', `/v1/bases/${base}/comments?table=People&record=${record}`)).body
  return { ann, ben, cy, base, clock, newBase, restart, commentsOn }
}

test('a commenter adds a file to a comment, and to nothing else', async () => {
  const { ann, ben, base, commentsOn } = await shared({ role: 'commenter' })
  const file = await ben.file(base)
  await ben.do(base, comment('', { files: [file] }))
  const { threads } = await commentsOn()
  expect(threads).toMatchObject([{ comments: [{ byName: 'ben', text: '', files: [file] }] }])
  expect(
    (await ann.app.request(`/api/bases/${base}/files/${file.id}`, { headers: { Cookie: ann.cookie } })).status,
  ).toBe(200)
  const no = await ben.edit(base, set('r_ada', { Papers: [file] }))
  expect([no.status, no.body.message]).toEqual([403, 'You are commenter here, and setValues needs editor'])
  // The server knows what the file is, and which files there are.
  expect((await ben.edit(base, comment('', { files: [{ ...file, size: 1 }] }))).body.message).toContain('Only the name')
  expect((await ben.edit(base, comment('', { files: [{ ...file, id: 'x_other' }] }))).body.message).toContain(
    'was not added',
  )
  const id = threads[0].comments[0].id
  expect((await ann.edit(base, { edit: 'changeComment', comment: id, files: [] })).status).toBe(403)
  expect((await ben.edit(base, { edit: 'changeComment', comment: id, files: [] })).body.message).toContain(
    'Write something',
  )
  await ben.do(base, { edit: 'changeComment', comment: id, text: 'Gone', files: [] })
  expect((await commentsOn()).threads[0].comments[0]).not.toHaveProperty('files')
})
test('who can only look adds no files', async () => {
  const { ben, base } = await shared({ role: 'viewer' })
  expect((await ben.upload(base, 'photo.png')).status).toBe(403)
})
test('files of comments come back with undo and from the trash, and stay out of copies', async () => {
  const { ann, base, commentsOn, newBase } = await shared()
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
  const file = await ann.file(base),
    unused = await ann.file(base, 'unused.png')
  await ann.do(base, comment('See', { files: [file] }))
  vi.setSystemTime(Date.now() + 25 * 60 * minute)
  await ann.file(base, 'later.png')
  const get = async (id: string, of = base) =>
    (await ann.app.request(`/api/bases/${of}/files/${id}`, { headers: { Cookie: ann.cookie } })).status
  expect([await get(file.id), await get(unused.id)]).toEqual([200, 404])

  const { id } = (await commentsOn()).threads[0].comments[0]
  const gone = await ann.do(base, { edit: 'deleteComment', comment: id })
  expect((await commentsOn()).threads).toEqual([])
  expect((await ann.undo(base, gone)).status).toBe(200)
  await ann.do(base, { edit: 'deleteRecords', table: 'People', records: ['r_ada'] })
  const { items } = (await ann.send('GET', `/api/bases/${base}/trash`)).body
  const back = { changeId: 'bring-back-1', session: 'session-x', items: [items[0].item] }
  expect((await ann.send('POST', `/api/bases/${base}/trash`, back)).status).toBe(200)
  expect((await commentsOn()).threads).toMatchObject([{ comments: [{ text: 'See', files: [file] }] }])

  const copy = (await ann.send('POST', `/api/bases/${base}/duplicate`, { title: 'Copy' })).body.id
  expect(JSON.stringify((await ann.send('GET', `/api/bases/${copy}`)).body)).not.toContain(file.id)
  expect(await get(file.id, copy)).toBe(404)
  const other = await newBase('Other')
  expect(await get(file.id, other)).toBe(404)
})
test('an agent adds a file to a comment, and reads it', async () => {
  const { ann, ben, base, commentsOn } = await shared({ role: 'commenter' })
  const path = `/v1/bases/${base}/comments/files`,
    content = Buffer.from(png).toString('base64'),
    asked = { table: 'People', record: 'r_ada', name: 'photo.png', content }
  const first = (await ben.send('POST', path, { ...asked, text: 'Look', changeId: 'the-same-one' })).body
  expect(first).toMatchObject({ comment: expect.stringMatching(/^c_/), file: { name: 'photo.png', width: 2 } })
  expect((await ben.send('POST', path, { ...asked, text: 'Look', changeId: 'the-same-one' })).body.comment).toBe(
    first.comment,
  )
  const second = await ben.send('POST', path, { ...asked, comment: first.comment, name: 'two.png' })
  expect(second.body.file.name).toBe('two.png')
  expect((await commentsOn('r_ada', ben)).threads).toMatchObject([
    { comments: [{ byName: 'Claude for ben', text: 'Look', files: [{ name: 'photo.png' }, { name: 'two.png' }] }] },
  ])
  const read = await ben.send('GET', `/v1/bases/${base}/files/${first.file.id}`)
  expect(read.body.content).toBe(content)
  expect((await ann.send('POST', path, { ...asked, comment: first.comment })).status).toBe(403)
  expect((await ben.send('POST', path, { ...asked, record: 'r_nobody' })).status).toBe(404)
  // A commenter's agent cannot put it in a record either.
  expect((await ben.send('POST', `/v1/bases/${base}/files`, { ...asked, field: 'Papers' })).status).toBe(403)
  ben.key = (await ben.send('POST', '/api/keys', { name: 'Reader', edits: false })).body.key
  expect((await ben.send('POST', path, asked)).status).toBe(403)
  expect((await ben.send('POST', `/v1/bases/${base}/watch`, { table: 'People', record: 'r_ada' })).status).toBe(403)
})

test('people are told of mentions, answers, comments, records they are put in and changes', async () => {
  const { ann, ben, cy, base, commentsOn } = await shared()
  await ben.do(base, comment(`Ask <@${cy.id}>`))
  // Ann made the record.
  expect(await ann.lines()).toEqual(['comment ben Ada'])
  expect(await cy.lines()).toEqual(['mention ben Ada'])
  expect((await cy.told())[0]).toMatchObject({
    ...{ base, title: 'Sales', table: 't_people', tableName: 'People', record: 'r_ada', text: 'Ask @cy', read: false },
  })
  expect(await ben.lines()).toEqual([])
  const replyTo = (await commentsOn()).threads[0].comments[0].id
  await ann.do(base, comment(`Yes <@${cy.id}>`, { replyTo }))
  // A mention counts before an answer, so it is one line.
  expect(await cy.lines()).toEqual(['mention ben Ada', 'mention ann Ada'])
  expect(await ben.lines()).toEqual(['reply ann Ada'])
  await cy.do(base, comment('Done', { replyTo }))
  expect(await ben.lines()).toEqual(['reply ann Ada', 'reply cy Ada'])

  await ann.do(base, set('r_bob', { Owner: [ben.id, ann.id], Deal: 5 }))
  expect(await ben.lines()).toContain('assigned ann Bob')
  expect((await ben.told())[0]).toMatchObject({ kind: 'assigned', fields: ['Owner'] })
  // Ben watches Ada, because he commented on her. Nobody watches Bob.
  await ann.do(base, set('r_ada', { Deal: 7 }), set('r_bob', { Deal: 7 }))
  expect(await ben.lines()).toEqual(['reply ann Ada', 'reply cy Ada', 'assigned ann Bob', 'change ann Ada'])
  // Nobody is told of what they do themselves.
  expect(await ann.lines()).toEqual(['comment ben Ada', 'reply cy Ada'])
})
test('of what their own agent does, people are told only where it mentions them', async () => {
  const { ann, ben, base, commentsOn } = await shared()
  await ann.watch(base, 'r_ada')
  await ann.agent(base, set('r_ada', { Deal: 1, Owner: [ann.id] }), comment('I looked at this'))
  expect(await ann.lines()).toEqual([])
  await ann.agent(base, comment(`<@${ann.id}> have a look`))
  expect(await ann.lines()).toEqual(['mention Claude for ann Ada'])
  await ben.agent(base, set('r_ada', { Deal: 2 }))
  expect(await ann.lines()).toEqual(['mention Claude for ann Ada', 'change Claude for ben Ada'])
  // What an agent writes does not make its person watch.
  await ben.agent(base, comment('Hm', { record: 'r_bob' }))
  expect((await commentsOn('r_bob', ben)).watching).toBe(false)
})
test('a comment written anew tells only who is new in it, and undoing tells nothing again', async () => {
  const { ann, ben, cy, base, commentsOn } = await shared()
  await ann.do(base, comment(`Hi <@${ben.id}>`))
  const { id } = (await commentsOn()).threads[0].comments[0]
  await ann.do(base, { edit: 'changeComment', comment: id, text: `Hi <@${ben.id}> and <@${cy.id}>` })
  expect([await ben.lines(), await cy.lines()]).toEqual([['mention ann Ada'], ['mention ann Ada']])
  const gone = await ann.do(base, { edit: 'deleteComment', comment: id })
  // What is gone is not shown any more.
  expect(await ben.lines()).toEqual([])
  await ann.undo(base, gone)
  expect(await ben.lines()).toEqual(['mention ann Ada'])
  await ann.do(base, { edit: 'changeComment', comment: id, text: 'Nobody' })
  expect(await ben.lines()).toEqual([])
})
test('changes of one record close together are one line, and so is one change of many records', async () => {
  const { ann, ben, cy, base, clock } = await shared()
  for (const id of ['ada', 'bob', 'cleo', 'dan']) await ben.watch(base, `r_${id}`)
  await ann.do(base, set('r_ada', { Deal: 1 }))
  await clock.pass(5 * minute)
  await cy.do(base, set('r_ada', { Deal: 2, Stage: 'Lead' }))
  expect(await ben.told()).toMatchObject([{ who: ['ann', 'cy'], fields: ['Deal', 'Stage'], more: 0 }])
  await clock.pass(11 * minute)
  await ann.do(base, set('r_ada', { Deal: 3 }))
  expect(await ben.told()).toHaveLength(2)
  await ben.send('POST', '/api/inbox/read', {})
  // What was read is not written on.
  await ann.do(base, set('r_ada', { Deal: 4 }))
  expect((await ben.told()).map(({ read }) => read)).toEqual([false, true, true])
  await ben.send('POST', '/api/inbox/read', {})

  const all = ['ada', 'bob', 'cleo', 'dan', 'eve'].map((id) => ({ id: `r_${id}`, values: { Deal: 9 } }))
  await ann.do(base, { edit: 'setValues', table: 'People', records: all })
  expect((await ben.told()).filter(({ read }) => !read)).toMatchObject([{ kind: 'change', record: 'r_ada', more: 3 }])
  const owned = all.map(({ id }) => ({ id, values: { Owner: [cy.id] } }))
  await ann.do(base, { edit: 'setValues', table: 'People', records: owned })
  expect(await cy.told()).toMatchObject([{ kind: 'assigned', more: 4 }])
})
test('commenting starts watching, and stopping holds', async () => {
  const { ann, ben, base, commentsOn } = await shared()
  const line = await ben.live(base)
  expect(await line('watching')).toEqual({ kind: 'watching', records: [] })
  await ben.do(base, comment('Hi'))
  expect(await line('watching')).toEqual({ kind: 'watching', records: ['t_people/r_ada'] })
  expect((await commentsOn('r_ada', ben)).watching).toBe(true)
  expect((await ben.watch(base, 'r_ada', false)).body).toEqual({ watching: false })
  expect(await line('watching')).toEqual({ kind: 'watching', records: [] })
  await ben.do(base, comment('Hi again'))
  await ann.do(base, comment('Hello'), set('r_ada', { Deal: 1 }))
  expect(await ben.lines()).toEqual([])
  // A mention still comes through.
  await ann.do(base, comment(`<@${ben.id}>?`))
  expect(await ben.lines()).toEqual(['mention ann Ada'])
  // Who made a record can stop as well.
  await ann.watch(base, 'r_ada', false)
  await ben.do(base, comment('Once more'))
  expect(await ann.lines()).toEqual(['comment ben Ada', 'comment ben Ada'])
  expect((await ben.watch(base, 'r_nobody')).status).toBe(404)
})
test('it arrives while any base is open', async () => {
  const { ann, ben, base } = await shared()
  const own = (await ben.send('POST', '/api/bases', { title: 'My own' })).body.id,
    line = await ben.live(own)
  await ann.do(base, comment(`<@${ben.id}>`))
  expect(await line('inbox')).toEqual({ kind: 'inbox' })
  const [item] = await ben.told()
  await ben.send('POST', '/api/inbox/read', { ids: [item?.id] })
  expect(await line('inbox')).toEqual({ kind: 'inbox' })
  expect((await ben.send('GET', '/api/inbox')).body).toMatchObject({ unread: 0, items: [{ read: true }] })
  // Nobody reads or marks what others were told.
  await ann.do(base, comment(`<@${ben.id}>`))
  const [other] = await ben.told()
  await ann.send('POST', '/api/inbox/read', { ids: [other?.id] })
  expect((await ben.send('GET', '/api/inbox')).body.unread).toBe(1)
})
test('nothing of a base reaches who can no longer open it', async () => {
  const { ann, ben, cy, base } = await shared()
  await ann.do(base, comment(`Secret <@${ben.id}>`))
  await ben.watch(base, 'r_bob')
  expect(await ben.told()).toHaveLength(1)
  await ann.send('DELETE', `/api/bases/${base}/members/${ben.id}`)
  await ann.do(base, set('r_bob', { Deal: 1 }))
  const nothing = { unread: 0, items: [] }
  expect((await ben.send('GET', '/api/inbox')).body).toEqual(nothing)
  expect((await ben.send('GET', '/v1/notifications?unread=false')).body).toEqual({ unread: 0, notifications: [] })
  expect((await ben.watch(base, 'r_bob')).status).toBe(404)
  await ann.do(base, comment(`<@${cy.id}>`), set('r_ada', { Owner: [cy.id] }))
  expect(await cy.told()).toHaveLength(2)
  // What is gone, or no longer so, is not shown either.
  await ann.do(base, set('r_ada', { Owner: null }))
  expect(await cy.lines()).toEqual(['mention ann Ada'])
  await ann.do(base, { edit: 'deleteRecords', table: 'People', records: ['r_ada'] })
  expect((await cy.send('GET', '/api/inbox')).body).toEqual(nothing)
  await ann.do(base, set('r_bob', { Owner: [cy.id] }))
  expect(await cy.told()).toHaveLength(1)
  await ann.send('DELETE', `/api/bases/${base}`)
  expect((await cy.send('GET', '/api/inbox')).body).toEqual(nothing)
})
test('each person says what they are told', async () => {
  const { ann, ben, base } = await shared()
  expect((await ben.send('GET', '/api/inbox/settings')).body).toEqual({ off: [], email: true, sendsMail: false })
  await ben.send('POST', '/api/inbox/settings', { off: ['mention', 'change'], email: false })
  expect((await ben.send('GET', '/api/inbox/settings')).body).toMatchObject({
    off: ['mention', 'change'],
    email: false,
  })
  await ben.watch(base, 'r_ada')
  await ann.do(base, comment(`<@${ben.id}>`), set('r_ada', { Deal: 1 }))
  // It is still a comment on a record that Ben watches.
  expect(await ben.lines()).toEqual(['comment ann Ada'])
  expect((await ben.send('POST', '/api/inbox/settings', { off: ['nonsense'], email: true })).status).toBe(400)
  expect((await new Person(ben.app).send('GET', '/api/inbox')).status).toBe(401)
})
test('an agent reads what its person was told, and watches for them', async () => {
  const { ann, ben, base } = await shared()
  await ben.send('POST', `/v1/bases/${base}/watch`, { table: 'People', record: 'r_ada' })
  await ann.do(base, set('r_ada', { Stage: 'Lead' }))
  await ann.do(base, comment(`<@${ben.id}> call her`))
  const { body } = await ben.send('GET', '/v1/notifications?limit=1')
  expect(body).toMatchObject({
    unread: 2,
    notifications: [
      { says: 'ann mentioned you on Ada', text: '@ben call her', address: `${origin}/#${base}/t_people/r_ada` },
    ],
    next: 1,
  })
  expect((await ben.send('GET', '/v1/notifications?after=1')).body.notifications).toMatchObject([
    { says: 'ann changed Stage of Ada' },
  ])
  // The person still finds them unread.
  expect((await ben.send('GET', '/api/inbox')).body.unread).toBe(2)
})
test('an agent marks what its person was told as read, and says what they want to hear', async () => {
  const { ann, ben, base } = await shared()
  await ann.do(base, comment(`<@${ben.id}> one`))
  await ann.do(base, comment(`<@${ben.id}> two`))
  await ann.do(base, comment(`<@${ben.id}> three`))
  const first = (await ben.send('GET', '/v1/notifications?limit=1')).body.notifications[0].id
  expect((await ben.send('POST', '/v1/notifications/read', { ids: [first] })).body).toEqual({ unread: 2 })
  // Nobody marks what others were told.
  const second = (await ben.send('GET', '/v1/notifications?limit=1')).body.notifications[0].id
  await ann.send('POST', '/v1/notifications/read', { ids: [second] })
  expect((await ben.send('GET', '/api/inbox')).body.unread).toBe(2)

  expect((await ben.send('GET', '/v1/notifications/settings')).body).toMatchObject({ off: [], email: true })
  const set = await ben.send('POST', '/v1/notifications/settings', { off: ['change'] })
  expect(set.body).toMatchObject({ off: ['change'], email: true })
  expect((await ben.send('POST', '/v1/notifications/settings', { email: false })).body).toMatchObject({
    ...{ off: ['change'], email: false },
  })
  const { body } = await ben.send('POST', '/api/keys', { name: 'Reader', edits: false })
  ben.key = body.key
  expect((await ben.send('GET', '/v1/notifications/settings')).body).toMatchObject({ off: ['change'], email: false })
  expect((await ben.send('POST', '/v1/notifications/settings', { off: [] })).status).toBe(403)
  expect((await ben.send('POST', '/v1/notifications/read', { all: true })).status).toBe(403)
  expect((await ann.send('POST', '/v1/notifications/read', {})).status).toBe(400)
})
test('what a workflow or a form writes is told too', async () => {
  const { ann, ben, base } = await shared()
  await ann.do(base, {
    ...{ edit: 'addWorkflow', table: 'People', name: 'Hand over', when: 'changed', fields: ['Stage'], on: true },
    steps: [{ kind: 'set', values: { Owner: [ben.id] } }],
  })
  await ann.do(base, set('r_ada', { Stage: 'Lead' }))
  expect(await ben.lines()).toEqual(['assigned Hand over Ada'])
})

test('mail comes once, after some quiet, with everything that is unread', async () => {
  const sent: Parameters<Mail>[0][] = []
  const { ann, ben, base, clock, restart } = await shared({ mail: async (message) => void sent.push(message) })
  expect((await ben.send('GET', '/api/inbox/settings')).body.sendsMail).toBe(true)
  await ben.watch(base, 'r_bob')
  await ann.do(base, comment(`Call\n<@${ben.id}>`))
  await clock.pass(3 * minute)
  await ann.do(base, set('r_bob', { Deal: 1 }))
  await clock.pass(4 * minute)
  expect(sent).toEqual([])
  // A server that was stopped goes on where it was.
  restart()
  await clock.pass(2 * minute)
  expect(sent).toEqual([
    {
      to: 'ben@example.com',
      subject: '2 notifications in Agent Tables',
      text: [
        `ann changed Deal of Bob (People in Sales)\n  ${origin}/#${base}/t_people/r_bob`,
        `ann mentioned you on Ada (People in Sales)\n  "Call @ben"\n  ${origin}/#${base}/t_people/r_ada`,
        `To switch these mails off, open ${origin}, press the bell and then Settings.`,
      ].join('\n\n'),
    },
  ])
  await clock.pass(60 * minute)
  expect(sent).toHaveLength(1)
  // After the mail, the same record starts a new line.
  await ann.do(base, set('r_bob', { Deal: 2 }))
  await clock.pass(6 * minute)
  expect(sent[1]?.subject).toBe('ann changed Deal of Bob in Sales')
  // Somebody who keeps changing things does not hold the mail up for good.
  for (let count = 0; count < 12; count++) {
    await ann.do(base, set('r_bob', { Deal: 10 + count }))
    await clock.pass(3 * minute)
  }
  expect(sent).toHaveLength(3)
})
test('no mail for what was read, what they may not see, or who does not want it', async () => {
  const sent: string[] = []
  const { ann, ben, cy, base, clock } = await shared({ mail: async ({ to }) => void sent.push(to) })
  const both = comment(`<@${ben.id}> <@${cy.id}>`)
  await ann.do(base, both)
  await ben.send('POST', '/api/inbox/read', {})
  await cy.send('POST', '/api/inbox/settings', { off: [], email: false })
  await clock.pass(60 * minute)
  expect(sent).toEqual([])
  await cy.send('POST', '/api/inbox/settings', { off: [], email: true })
  await clock.pass(60 * minute)
  // Switching it on does not send what is old.
  expect(sent).toEqual([])
  await ann.do(base, both)
  await ann.send('DELETE', `/api/bases/${base}/members/${ben.id}`)
  await clock.pass(60 * minute)
  expect(sent).toEqual(['cy@example.com'])
})
test('mail that fails is tried three times', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  let tries = 0
  const { ann, ben, base, clock } = await shared({
    mail: async () => {
      tries++
      throw new Error('No mail today')
    },
  })
  await ann.do(base, comment(`<@${ben.id}>`))
  await clock.pass(6 * minute)
  expect(tries).toBe(1)
  await clock.pass(600 * minute)
  expect(tries).toBe(3)
  expect(errors).toHaveBeenCalledTimes(3)
  expect((await ben.send('GET', '/api/inbox')).body.unread).toBe(1)
})
test('a name cannot start a new line in a mail', async () => {
  const sent: Parameters<Mail>[0][] = []
  const { ann, ben, base, clock } = await shared({ mail: async (message) => void sent.push(message) })
  await ann.do(base, set('r_ada', { Name: 'Ada\r\nBcc: all@example.com' }))
  await ann.do(base, comment(`<@${ben.id}>`))
  await clock.pass(6 * minute)
  expect(sent[0]?.subject).toBe('ann mentioned you on Ada Bcc: all@example.com in Sales')
})
