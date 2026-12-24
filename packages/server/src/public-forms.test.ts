import { type HeldFile, packFile, type RawEdit } from '@agent-tables/engine'
import { afterEach, expect, test, vi } from 'vitest'
import { type Clock, realClock } from './clock.ts'
import type { FileLimits } from './files.ts'
import { createTables } from './index.ts'

const origin = 'http://localhost:4500'
const closing: (() => void)[] = []
afterEach(() => {
  vi.useRealTimers()
  for (const close of closing.splice(0)) close()
})
type Reply = ReturnType<typeof JSON.parse>
type Bytes = Uint8Array<ArrayBuffer>
const text = (words: string): Bytes => new TextEncoder().encode(words)
const pdf = text('%PDF-1.7 hello')
const png = Uint8Array.from([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a,
  ...Array<number>(8).fill(0),
  0,
  0,
  0,
  3,
  0,
  0,
  0,
  2,
])

/** Ann's base with an open form, and people without an account who have the link to it. */
async function asking(
  questions: readonly object[],
  { fileLimits, proxies = 0, clock = realClock }: { fileLimits?: FileLimits; proxies?: number; clock?: Clock } = {},
) {
  const { app, close } = createTables({
    database: ':memory:',
    origin,
    proxies,
    clock,
    ...(fileLimits === undefined ? {} : { fileLimits }),
  })
  closing.push(close)
  let cookie = '',
    turn = 0
  const call = async (method: string, path: string, body?: BodyInit, headers = {}, from = '1.1.1.1') => {
    const response = await app.request(
      path,
      { method, headers: { Origin: origin, ...headers }, ...(body === undefined ? {} : { body }) },
      { incoming: { socket: { remoteAddress: from } } },
    )
    const said = await response.text()
    return {
      status: response.status,
      headers: response.headers,
      said,
      body: (said.startsWith('{') ? JSON.parse(said) : {}) as Reply,
    }
  }
  const ann = async (method: string, path: string, body?: unknown) => {
    const reply = await call(method, path, body === undefined ? undefined : JSON.stringify(body), { Cookie: cookie })
    cookie = reply.headers.get('Set-Cookie')?.split(';')[0] ?? cookie
    return reply
  }
  await ann('POST', '/api/sign-up', { name: 'Ann', email: 'ann@example.com', password: 'long enough 1' })
  const { id } = (await ann('POST', '/api/bases', { title: 'Jobs' })).body
  const edit = async (...edits: readonly RawEdit[]) => {
    const { revision } = (await ann('GET', `/api/bases/${id}`)).body
    const sent = { changeId: `change-${++turn}`, baseRevision: revision, session: 'the page', says: 'Test', edits }
    return ann('POST', `/api/bases/${id}/changes`, sent)
  }
  const done = await edit(
    { edit: 'addTable', id: 't_jobs', name: 'Jobs', fields: [{ id: 'f_job', name: 'Name', kind: 'text' }] },
    {
      edit: 'addTable',
      id: 't_people',
      name: 'People',
      fields: [
        { id: 'f_name', name: 'Name', kind: 'text' },
        { id: 'f_cv', name: 'CV', kind: 'files' },
        { id: 'f_photo', name: 'Photo', kind: 'files' },
        { id: 'f_for', name: 'Job', kind: 'link', table: 'Jobs' },
      ],
    },
    {
      edit: 'addRecords',
      table: 'Jobs',
      records: [
        { id: 'r_cook', values: { Name: 'Cook' } },
        { id: 'r_spy', values: { Name: 'Spy' } },
      ],
    },
    { edit: 'addForm', id: 'm_ask', table: 'People', name: 'Apply', open: true, questions },
    { edit: 'addForm', id: 'm_other', table: 'People', name: 'Other', open: true, questions },
  )
  expect(done.said).not.toContain('refused')
  const door = (form = 'm_ask') => `/api/forms/${id}/${form}`
  return {
    app,
    id: id as string,
    ann,
    edit,
    call,
    look: (pass = '', form = 'm_ask') => call('GET', door(form), undefined, { 'X-Form-Pass': pass }),
    answer: (answers: object, { pass = '', form = 'm_ask' } = {}) =>
      call('POST', door(form), JSON.stringify({ answers }), { 'X-Form-Pass': pass }),
    unlock: (password: string, from?: string, headers = {}) =>
      call('POST', `${door()}/pass`, JSON.stringify({ password }), headers, from),
    find: (search: string, field = 'f_for', pass = '') =>
      call('POST', `${door()}/records`, JSON.stringify({ field, search }), { 'X-Form-Pass': pass }),
    upload: (
      field: string,
      name: string,
      content: Bytes,
      { pass = '', form = 'm_ask', from = '1.1.1.1', size = content.length } = {},
    ) =>
      call(
        'POST',
        `${door(form)}/files/${field}`,
        content,
        { 'X-Form-Pass': pass, 'X-File-Name': encodeURIComponent(name), 'Content-Length': String(size) },
        from,
      ),
    records: async (): Promise<Reply[]> =>
      Object.values((await ann('GET', `/api/bases/${id}`)).body.base.tables.t_people.records),
    file: (file: string) => ann('GET', `/api/bases/${id}/files/${file}`),
  }
}
const cv = [{ field: 'Name' }, { field: 'CV', most: 2 }]
/** An agent that acts for Ann. */
async function agentOf({ ann, call }: Pick<Awaited<ReturnType<typeof asking>>, 'ann' | 'call'>, edits = true) {
  const { key } = (await ann('POST', '/api/keys', { name: 'Claude', edits })).body
  return (method: string, path: string, body?: unknown) =>
    call(method, `/v1${path}`, body === undefined ? undefined : JSON.stringify(body), {
      Authorization: `Bearer ${key}`,
    })
}

test('somebody without an account sends files with an answer, and only members read them', async () => {
  const { id, look, upload, answer, records, file, call } = await asking(cv)
  expect((await look()).body).toMatchObject({
    mostInFile: 10_000_000,
    form: { questions: [{}, { takes: 'any', most: 2 }] },
  })
  const sent = (await upload('f_cv', 'Zoë <b>.html', text('<script>alert(1)</script>'))).body.file as HeldFile
  expect(sent).toMatchObject({ name: 'Zoë <b>.html', type: 'application/octet-stream' })
  // Nobody outside gets it back, before or after it is sent.
  expect((await call('GET', `/api/forms/${id}/m_ask/files/f_cv`)).status).not.toBe(200)
  expect((await call('GET', `/api/bases/${id}/files/${sent.id}`)).status).toBe(401)
  expect((await answer({ f_name: 'Zoe', f_cv: [packFile(sent)] })).status).toBe(200)
  expect(await records()).toMatchObject([{ values: { f_name: 'Zoe', f_cv: [packFile(sent)] } }])
  const read = await file(sent.id)
  expect(read.said).toBe('<script>alert(1)</script>')
  expect(read.headers.get('Content-Type')).toBe('application/octet-stream')
  expect(read.headers.get('Content-Disposition')).toMatch(/^attachment/)
  expect(read.headers.get('Content-Security-Policy')).toContain('sandbox')
})
test('files come in only where a form that is open asks for them', async () => {
  const { edit, upload } = await asking(cv)
  for (const field of ['f_photo', 'f_name', 'f_nothing', 'constructor'])
    expect((await upload(field, 'a.txt', text('a'))).status).toBe(404)
  expect((await upload('f_cv', 'a.txt', text('a'), { form: 'm_none' })).status).toBe(404)
  await edit({ edit: 'changeForm', form: 'Apply', open: false })
  expect((await upload('f_cv', 'a.txt', text('a'))).status).toBe(404)
  await edit({ edit: 'changeForm', form: 'Apply', open: true, questions: [{ field: 'Name' }] })
  expect((await upload('f_cv', 'a.txt', text('a'))).status).toBe(404)
})
test('an upload counts once, in the same question of the same form, as it was', async () => {
  const { id, upload, answer, records, app, ann } = await asking([
    { field: 'Name' },
    { field: 'CV' },
    { field: 'Photo' },
  ])
  const one = (await upload('f_cv', 'a.txt', text('a'))).body.file as HeldFile
  const again = 'a.txt is no longer here. Take it out and add it again'
  expect((await answer({ f_cv: [one] }, { form: 'm_other' })).body.message).toBe(again)
  expect((await answer({ f_photo: [one] })).body.message).toBe(again)
  expect((await answer({ f_cv: [{ ...one, type: 'image/png' }] })).status).toBe(400)
  expect((await answer({ f_cv: [one] })).status).toBe(200)
  expect((await answer({ f_cv: [one] })).body.message).toBe(again)
  // A file of a member is out of reach too, even for somebody who knows all about it.
  const inside = await app.request(`/api/bases/${id}/files`, {
    method: 'POST',
    headers: { Origin: origin, Cookie: await cookieOf(ann), 'X-File-Name': 'plan.txt' },
    body: text('plan'),
  })
  const { file } = (await inside.json()) as Reply
  expect((await answer({ f_cv: [file] })).status).toBe(400)
  expect(await records()).toHaveLength(1)
})
/** Signs in again, for requests that bring something else than JSON. */
async function cookieOf(ann: (method: string, path: string, body?: unknown) => Promise<{ headers: Headers }>) {
  const { headers } = await ann('POST', '/api/sign-in', { email: 'ann@example.com', password: 'long enough 1' })
  return headers.get('Set-Cookie')?.split(';')[0] ?? ''
}
test('the content decides whether a file is a picture or a PDF', async () => {
  const { upload } = await asking([
    { field: 'CV', takes: 'pdf' },
    { field: 'Photo', takes: 'pictures' },
  ])
  expect((await upload('f_cv', 'cv.pdf', pdf)).status).toBe(200)
  expect((await upload('f_cv', 'cv.pdf', text('<html>'))).body.message).toBe('cv.pdf is not a PDF')
  expect((await upload('f_cv', 'cv.html', pdf)).status).toBe(400)
  expect((await upload('f_photo', 'me.png', png)).body.file).toMatchObject({ type: 'image/png', width: 3 })
  expect((await upload('f_photo', 'me.png', text('<svg/>'))).status).toBe(400)
})
test('a file that is too large is refused before it is read, and one that lies about its size while it is', async () => {
  const { call, id, upload } = await asking(cv, { fileLimits: { file: 100, base: 4_000 } })
  let read = 0
  const slow = new ReadableStream({
    pull(stream) {
      read += 60
      stream.enqueue(new Uint8Array(60))
      if (read > 10_000) stream.close()
    },
  })
  const headers = { 'X-File-Name': 'a.txt' }
  const send = (more: object) =>
    call('POST', `/api/forms/${id}/m_ask/files/f_cv`, slow, { ...headers, ...more }).catch(() => undefined)
  expect((await upload('f_cv', 'a.txt', text('a'), { size: 101 })).status).toBe(413)
  // A request of this kind needs "duplex", which the types do not know.
  const lying = await send({})
  expect(lying === undefined || lying.status === 413).toBe(true)
  expect(read).toBeLessThan(1_000)
})
test('one visitor and one base take only so many files', async () => {
  const { upload } = await asking(cv, { fileLimits: { file: 1_000, base: 16_000 } })
  // A quarter of half the base may wait to be sent.
  const big = new Uint8Array(900)
  for (const from of ['2.0.0.1', '2.0.0.2']) expect((await upload('f_cv', 'a.bin', big, { from })).status).toBe(200)
  expect((await upload('f_cv', 'a.bin', big, { from: '2.0.0.3' })).body.message).toContain('no room for more files')
  const statuses: number[] = []
  for (let at = 0; at < 61; at++) statuses.push((await upload('f_cv', 'a.txt', text('a'))).status)
  expect(statuses.slice(0, 60).every((status) => status === 200)).toBe(true)
  expect(statuses[60]).toBe(429)
  expect((await upload('f_cv', 'a.txt', text('a'), { from: '3.3.3.3' })).status).toBe(200)
})
test('files that nobody sent are deleted after a day', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  const { upload, answer, file } = await asking(cv)
  const used = (await upload('f_cv', 'used.txt', text('used'))).body.file,
    left = (await upload('f_cv', 'left.txt', text('left'))).body.file
  expect((await answer({ f_cv: [used] })).status).toBe(200)
  vi.advanceTimersByTime(22 * 60 * 60_000)
  expect((await file(left.id)).status).toBe(200)
  vi.advanceTimersByTime(4 * 60 * 60_000)
  expect((await file(left.id)).status).toBe(404)
  expect((await file(used.id)).status).toBe(200)
  expect((await answer({ f_cv: [left] })).status).toBe(400)
})

test('a link question finds records by name, and takes only those it offers', async () => {
  const { edit, look, find, answer, records } = await asking([{ field: 'Name' }, { field: 'Job', names: true }])
  await edit({
    edit: 'changeField',
    table: 'People',
    field: 'Job',
    filter: { rules: [{ field: 'Name', test: 'isNot', value: 'Spy' }] },
  })
  expect((await look()).said).not.toMatch(/Cook|Spy|t_jobs|"Jobs"/)
  expect((await find('')).body).toEqual({ records: [{ id: 'r_cook', name: 'Cook' }], more: false })
  expect((await find('spy')).body.records).toEqual([])
  expect((await find('', 'f_name')).status).toBe(404)
  const no = 'Job: Something you chose is no longer on the list. Choose again'
  for (const job of ['r_spy', 'r_nothing']) expect((await answer({ f_for: [job] })).body.message).toBe(no)
  expect((await answer({ f_name: 'Zoe', f_for: ['r_cook'] })).status).toBe(200)
  expect(await records()).toMatchObject([{ values: { f_name: 'Zoe', f_for: ['r_cook'] } }])
  let last = 0
  for (let at = 0; at < 120; at++) last = (await find('c')).status
  expect(last).toBe(429)
})
test('answers to a section that was not shown are not taken', async () => {
  const when = { field: 'Name', test: 'is', value: 'Zoe' }
  const { answer, records, upload } = await asking([
    { field: 'Name' },
    { heading: 'Papers', when },
    { field: 'CV', required: true },
  ])
  const { file } = (await upload('f_cv', 'a.txt', text('a'))).body
  expect((await answer({ f_name: 'Zoe' })).body.message).toBe('CV: This one is needed')
  expect((await answer({ f_name: 'Bob', f_cv: [file] })).status).toBe(200)
  expect((await records())[0]?.values).toEqual({ f_name: 'Bob' })
})

test('a form with a password shows and takes nothing without it', async () => {
  const world = await asking([...cv, { field: 'Job', names: true }])
  const { id, ann, look, answer, upload, find, unlock } = world
  const set = (password: string | null) => ann('POST', `/api/bases/${id}/form-passwords`, { form: 'm_ask', password })
  expect((await set('short')).status).toBe(400)
  expect((await set('open sesame')).body).toEqual({ form: 'm_ask', hasPassword: true })
  const shut = await look()
  expect(shut).toMatchObject({ status: 401, body: { refused: 'needs_password' } })
  expect(shut.said).not.toMatch(/Name|Apply/)
  for (const reply of [await answer({ f_name: 'A' }), await upload('f_cv', 'a.txt', text('a')), await find('')])
    expect(reply.status).toBe(401)
  expect((await look('', 'm_other')).status).toBe(200)
  expect(await unlock('open sesam')).toMatchObject({ status: 403, body: { message: 'This password is wrong' } })
  const { pass } = (await unlock('open sesame')).body
  expect((await look(pass)).body.form.name).toBe('Apply')
  expect((await find('', 'f_for', pass)).status).toBe(200)
  const { file } = (await upload('f_cv', 'a.txt', text('a'), { pass })).body
  expect((await answer({ f_name: 'A', f_cv: [file] }, { pass })).status).toBe(200)
  // A pass cannot be stretched, and a new password ends it.
  const [until = '', sign] = String(pass).split('.')
  for (const bad of [`${Number(until) + 1}.${sign}`, `${until}.`, 'x', '9999999999999.'])
    expect((await look(bad)).status).toBe(401)
  await set('open barley')
  expect((await look(pass)).status).toBe(401)
  await set(null)
  expect((await look()).status).toBe(200)
})
test('a pass ends by itself', async () => {
  let now = Date.now()
  const { id, ann, look, unlock } = await asking(cv, { clock: { ...realClock, now: () => now } })
  await ann('POST', `/api/bases/${id}/form-passwords`, { form: 'Apply', password: 'open sesame' })
  const { pass } = (await unlock('open sesame')).body
  now += 60 * 60_000
  expect((await look(pass)).status).toBe(200)
  now += 61 * 60_000
  expect((await look(pass)).status).toBe(401)
})
test('guesses are limited for each visitor, however the address is dressed up', async () => {
  const { id, ann, unlock } = await asking(cv, { proxies: 1 })
  await ann('POST', `/api/bases/${id}/form-passwords`, { form: 'Apply', password: 'open sesame' })
  // Only the last address is from the proxy. The visitor made up the others.
  const guess = (at: number, from: string) =>
    unlock('wrong guess', '10.0.0.1', { 'X-Forwarded-For': `9.9.9.${at}, ${from}` })
  for (let at = 0; at < 10; at++) expect((await guess(at, `2001:db8:1:2::${at + 1}`)).status).toBe(403)
  expect((await guess(11, '2001:0db8:1:2:ffff::1')).status).toBe(429)
  expect((await unlock('open sesame', '10.0.0.1', { 'X-Forwarded-For': '2001:db8:1:2::77' })).status).toBe(429)
  expect((await unlock('open sesame', '10.0.0.1', { 'X-Forwarded-For': '2001:db8:1:3::77' })).status).toBe(200)
})
test('right passwords do not count as tries', async () => {
  const { id, ann, unlock } = await asking(cv)
  await ann('POST', `/api/bases/${id}/form-passwords`, { form: 'Apply', password: 'open sesame' })
  for (let at = 0; at < 12; at++) expect((await unlock('open sesame')).status).toBe(200)
})
test('the password is nowhere in the base, its export or its history', async () => {
  const { id, ann, call } = await asking(cv)
  await ann('POST', `/api/bases/${id}/form-passwords`, { form: 'Apply', password: 'open sesame' })
  const agent = await agentOf({ ann, call })
  const { revision } = (await ann('GET', `/api/bases/${id}`)).body
  for (const path of [`/bases/${id}`, `/bases/${id}/file`, `/bases/${id}/history`])
    expect((await agent('GET', path)).said).not.toMatch(/open sesame|"hash"/)
  expect(revision).toBe(1)
  expect((await ann('GET', `/api/bases/${id}/form-passwords`)).body.forms).toEqual([
    { form: 'm_ask', changed: expect.any(String) },
  ])
})
test('an agent sets up all of it, reads it back but the password, and one that only reads cannot', async () => {
  const world = await asking(cv),
    { id, look } = world
  const agent = await agentOf(world)
  const path = `/bases/${id}/forms/password`
  expect((await agent('POST', path, { form: 'Apply', password: 'open sesame' })).body.hasPassword).toBe(true)
  const [ask, other] = (await agent('GET', `/bases/${id}`)).body.forms
  expect(ask).toMatchObject({
    hasPassword: true,
    address: `${origin}/#form/${id}/m_ask`,
    embedAddress: `${origin}/form/${id}/m_ask`,
    questions: [{ field: 'Name' }, { field: 'CV', takes: 'any', most: 2 }],
  })
  expect(other.hasPassword).toBe(false)
  const reader = await agentOf(world, false)
  expect((await reader('POST', path, { form: 'Apply', password: null })).status).toBe(403)
  expect((await look()).status).toBe(401)
  expect((await agent('POST', path, { form: 'Nothing', password: null })).status).toBe(404)
  expect((await agent('POST', path, { form: 'Apply', password: null })).status).toBe(200)
  expect((await look()).status).toBe(200)
})
test('other sites can frame the page of a form and no other', async () => {
  const { id, call } = await asking(cv)
  expect((await call('GET', `/form/${id}/m_ask`)).headers.has('X-Frame-Options')).toBe(false)
  for (const path of [
    '/',
    `/form/${id}`,
    `/form/${id}/m_ask/more`,
    `/api/forms/${id}/m_ask`,
    `/api/bases/${id}`,
    '/healthz',
  ])
    expect((await call('GET', path)).headers.get('X-Frame-Options')).toBe('DENY')
})
