import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { buffer } from 'node:stream/consumers'
import type { Pretender } from '@agent-access/client/testing'
import { type HeldFile, packFile, type RawEdit } from '@agent-tables/engine'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterEach, expect, test, vi } from 'vitest'
import { crew } from './crew.ts'
import { type Bucket, bucketFrom, type createTables } from './index.ts'
import type { FileLimits } from './rules/files.ts'
import { closing, serve } from './test-server.ts'

const origin = 'http://localhost:4500'
afterEach(() => {
  vi.useRealTimers()
})
/** What came back. The tests say what it should be. */
type Reply = ReturnType<typeof JSON.parse>
type App = ReturnType<typeof createTables>['app']
let turn = 0

class Browser {
  readonly #app: App
  readonly #session = `session-${++turn}`
  readonly who: Pretender | undefined
  constructor(app: App, who?: Pretender) {
    this.#app = app
    this.who = who
  }
  raw(method: string, path: string, body?: BodyInit, headers: Record<string, string> = {}): Promise<Response> {
    return Promise.resolve(
      this.#app.request(path, {
        method,
        headers: { Cookie: this.who?.cookie ?? '', Origin: origin, ...headers },
        ...(body === undefined ? {} : { body }),
      }),
    )
  }
  async send(method: string, path: string, body?: unknown): Promise<{ status: number; body: Reply }> {
    const response = await this.raw(method, path, body === undefined ? undefined : JSON.stringify(body))
    return { status: response.status, body: await response.json() }
  }
  async upload(base: string, name: string, content: Uint8Array<ArrayBuffer> | string) {
    const headers = { 'X-File-Name': encodeURIComponent(name), 'Content-Type': 'image/png' }
    const response = await this.raw('POST', `/api/bases/${base}/files`, content, headers)
    const body: Reply = await response.json()
    return { status: response.status, message: body.message as string, file: body.file as HeldFile }
  }
  get(base: string, file: string, headers?: Record<string, string>): Promise<Response> {
    return this.raw('GET', `/api/bases/${base}/files/${file}`, undefined, headers)
  }
  async edit(base: string, ...edits: readonly RawEdit[]) {
    const { revision } = (await this.send('GET', `/api/bases/${base}`)).body
    const sent = { changeId: `change-${++turn}`, baseRevision: revision, session: this.#session, says: 'Test', edits }
    return this.send('POST', `/api/bases/${base}/changes`, sent)
  }
  undo(base: string, undoes: string) {
    const sent = { changeId: `undoing-${++turn}`, session: this.#session, undoes }
    return this.send('POST', `/api/bases/${base}/undo`, sent)
  }
}
const people: RawEdit = {
  edit: 'addTable',
  id: 't_people',
  name: 'People',
  fields: [
    { id: 'f_name', name: 'Name', kind: 'text' },
    { id: 'f_files', name: 'Papers', kind: 'files' },
  ],
}
const set = (files: readonly unknown[]): RawEdit => ({
  edit: 'setValues',
  table: 'People',
  records: [{ id: 'r_ada', values: { Papers: files } }],
})
const remove: RawEdit = { edit: 'deleteRecords', table: 'People', records: ['r_ada'] }

/** Ann has a base with one record. Ben has the role in it that is asked for, or none. */
async function shared({
  role,
  ...settings
}: {
  role?: string
  fileLimits?: FileLimits
  bucket?: Bucket | undefined
} = {}) {
  const team = crew(origin)
  const { app } = await serve({ people: team.people, origin, ...settings })
  const ann = new Browser(app, team.join('ann')),
    ben = new Browser(app, team.join('ben'))
  const give = async (one: Browser, base: string, role: string | null) => {
    if (one.who !== undefined) expect(await team.share(app, ann.who?.cookie ?? '', base, one.who, role)).toBe(200)
  }
  const newBase = async (by: Browser): Promise<string> => {
    const { id } = (await by.send('POST', '/api/bases', { title: 'Sales' })).body
    const add = { edit: 'addRecords', table: 'People', records: [{ id: 'r_ada', values: { Name: 'Ada' } }] }
    expect((await by.edit(id, people, add)).status).toBe(200)
    return id
  }
  const base = await newBase(ann),
    other = await newBase(ann)
  await give(ben, role === undefined ? other : base, role ?? 'viewer')
  const papers = async (of = base): Promise<string[] | undefined> =>
    (await ann.send('GET', `/api/bases/${of}`)).body.base.tables.t_people.records.r_ada?.values.f_files
  return { team, give, app, ann, ben, base, other, newBase, papers }
}
const latin = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0))
/** Starts as a picture that is 2 by 3. */
const png = (rest = '') => latin(`\x89PNG\r\n\x1A\n\0\0\0\rIHDR\0\0\0\x02\0\0\0\x03${rest}`)

test('a file goes in a record, and comes back as it was', async () => {
  const { ann, base, papers } = await shared()
  const { file } = await ann.upload(base, 'Фото 1.png', png())
  expect(file).toEqual({ id: file.id, name: 'Фото 1.png', type: 'image/png', size: 24, width: 2, height: 3 })
  expect((await ann.edit(base, set([file]))).status).toBe(200)
  expect(await papers()).toEqual([packFile(file)])
  const got = await ann.get(base, file.id)
  expect(new Uint8Array(await got.arrayBuffer())).toEqual(png())
  // The browser asks each time, and gets the content only once.
  expect(got.headers.get('Cache-Control')).toBe('private, no-cache')
  const again = await ann.get(base, file.id, { 'If-None-Match': got.headers.get('ETag') ?? '' })
  expect([again.status, await again.text()]).toEqual([304, ''])
  expect((await ann.get(base, 'x_nothing')).status).toBe(404)
})
test('only people who can open the base get a file, and only editors add one', async () => {
  const { give, app, ann, ben, base, other } = await shared()
  const { file } = await ann.upload(base, 'secret.png', png())
  await ann.edit(base, set([file]))
  expect((await ben.get(base, file.id)).status).toBe(404)
  // The ID gives nothing through a base that Ben can open.
  expect((await ben.get(other, file.id)).status).toBe(404)
  expect((await ann.get(other, file.id)).status).toBe(404)
  expect((await new Browser(app).get(base, file.id)).status).toBe(401)
  expect((await new Browser(app).upload(base, 'a.png', png())).status).toBe(401)
  expect((await ben.upload(base, 'a.png', png())).status).toBe(404)
  expect((await ben.upload(other, 'a.png', png())).status).toBe(403)
  await give(ben, base, 'viewer')
  const seen = await ben.get(base, file.id)
  expect(seen.status).toBe(200)
  await give(ben, base, null)
  expect((await ben.get(base, file.id, { 'If-None-Match': seen.headers.get('ETag') ?? '' })).status).toBe(404)
})
test('a page on another site cannot send a file', async () => {
  const { ann, base } = await shared()
  const sent = await ann.raw('POST', `/api/bases/${base}/files`, png(), { Origin: 'https://evil.example' })
  expect(sent.status).toBe(403)
})
test('a record can only name files that were added to its own base, as they are', async () => {
  const { ann, base, other, papers } = await shared()
  const { file } = await ann.upload(base, 'a.png', png())
  const elsewhere = await ann.edit(other, set([file]))
  expect(elsewhere).toMatchObject({ status: 400, body: { message: expect.stringContaining('was not added to this') } })
  expect((await ann.edit(base, set([{ ...file, id: 'x_madeup' }]))).status).toBe(400)
  for (const lie of [{ type: 'text/html' }, { size: 1 }, { width: 9 }])
    expect((await ann.edit(base, set([{ ...file, ...lie }]))).status, JSON.stringify(lie)).toBe(400)
  // One good and one bad mention of the same file in one change are still refused.
  expect((await ann.edit(base, set([file]), set([{ ...file, size: 1 }]))).status).toBe(400)
  // Neither can a workflow or a new record bring one in.
  const values = { Name: 'B', Papers: [{ ...file, id: 'x_madeup' }] }
  expect((await ann.edit(base, { edit: 'addRecords', table: 'People', records: [{ values }] })).status).toBe(400)
  expect(await papers()).toBeUndefined()
  expect((await ann.edit(base, set([{ ...file, name: 'b.png' }]))).status).toBe(200)
})

test('what is not a harmless picture is a download that cannot run here', async () => {
  const { ann, base } = await shared()
  const script = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>'
  for (const [name, content] of [
    ['page.html', '<!doctype html><script>alert(1)</script>'],
    ['drawing.svg', script],
    ['drawing.png', script],
    ['page.png', '<html><script>alert(1)</script>'],
    ['app.js', 'alert(1)'],
    ['paper.pdf', '%PDF-1.7'],
  ] as const) {
    const { file } = await ann.upload(base, name, content)
    expect(file.type, name).not.toMatch(/image|html|svg|script/)
    for (const query of ['', '?name=x.html', '?download']) {
      const { status, headers } = await ann.get(base, file.id + query)
      expect(status).toBe(200)
      expect(headers.get('Content-Type'), name).toBe('application/octet-stream')
      expect(headers.get('Content-Disposition'), name).toMatch(/^attachment; /)
      expect(headers.get('X-Content-Type-Options')).toBe('nosniff')
      expect(headers.get('Content-Security-Policy')).toBe("default-src 'none'; frame-ancestors 'none'; sandbox")
      expect(headers.get('Cross-Origin-Resource-Policy')).toBe('same-origin')
    }
  }
})
test('a picture shows, held to the same rules, whatever it is called', async () => {
  const { ann, base } = await shared()
  const { file } = await ann.upload(base, 'page.html', png('<script>alert(1)</script>'))
  const { headers } = await ann.get(base, file.id)
  expect(headers.get('Content-Type')).toBe('image/png')
  expect(headers.get('Content-Disposition')).toMatch(/^inline; /)
  expect(headers.get('X-Content-Type-Options')).toBe('nosniff')
  expect(headers.get('Content-Security-Policy')).toBe("default-src 'none'; frame-ancestors 'none'; sandbox")
  expect((await ann.get(base, `${file.id}?download`)).headers.get('Content-Disposition')).toMatch(/^attachment; /)
})
test('a name cannot break out of its header', async () => {
  const { ann, base } = await shared()
  const wild = 'a"; filename="evil.html"\r\nSet-Cookie: x=1\\ é\u202E%41.pdf'
  const { file } = await ann.upload(base, wild, 'text')
  expect(file.name).toBe('a"; filename="evil.html"Set-Cookie: x=1- é%41.pdf')
  const plain = 'a_; filename=_evil.html_Set-Cookie: x=1- __41.pdf',
    whole = encodeURIComponent(file.name)
  for (const query of ['', `?name=${encodeURIComponent(wild)}`]) {
    const { headers } = await ann.get(base, file.id + query)
    expect(headers.get('Content-Disposition')).toBe(`attachment; filename="${plain}"; filename*=UTF-8''${whole}`)
    expect(headers.get('Set-Cookie')).toBeNull()
  }
  // A name that is not encoded well is taken as it is.
  const sent = await ann.raw('POST', `/api/bases/${base}/files`, 'x', { 'X-File-Name': '100%' })
  expect(await sent.json()).toMatchObject({ file: { name: '100%' } })
})

test('a file and all files of a base take only so much room', async () => {
  const { app, ann, base, other } = await shared({ fileLimits: { file: 100, base: 250 } })
  expect((await ann.send('GET', '/api/me')).body.mostInFile).toBe(100)
  expect((await ann.upload(base, 'a.txt', 'x'.repeat(101))).status).toBe(413)
  // Without a length up front, it is counted while it comes in.
  for (const [size, status] of [
    [100, 200],
    [101, 413],
  ] as const) {
    const sent = {
      method: 'POST',
      headers: { Cookie: ann.who?.cookie ?? '', Origin: origin },
      body: new Response('x'.repeat(size)).body,
      duplex: 'half',
    }
    const reply = await app.request(new Request(`${origin}/api/bases/${other}/files`, sent as RequestInit))
    expect(reply.status).toBe(status)
  }
  expect((await ann.upload(base, 'a.txt', '')).status).toBe(400)
  for (const name of ['a.txt', 'b.txt']) expect((await ann.upload(base, name, 'x'.repeat(100))).status).toBe(200)
  const full = await ann.upload(base, 'c.txt', 'x'.repeat(100))
  expect(full).toMatchObject({ status: 413, message: expect.stringContaining('no room for c.txt') })
  expect((await ann.upload(other, 'c.txt', 'x'.repeat(100))).status).toBe(200)
})
test('a file that never got into a record goes after a day, and one that did stays', async () => {
  const { ann, base } = await shared({ fileLimits: { file: 100, base: 150 } })
  const used = (await ann.upload(base, 'used.txt', 'same')).file,
    unused = (await ann.upload(base, 'unused.txt', 'same')).file,
    alone = (await ann.upload(base, 'alone.txt', 'x'.repeat(100))).file
  await ann.edit(base, set([used]))
  await ann.edit(base, set([]))
  expect((await ann.upload(base, 'more.txt', 'y'.repeat(100))).status).toBe(413)
  vi.useFakeTimers({ now: Date.now() + 25 * 60 * 60 * 1000, toFake: ['Date'] })
  expect((await ann.upload(base, 'more.txt', 'y'.repeat(100))).status).toBe(200)
  expect((await ann.get(base, unused.id)).status).toBe(404)
  expect((await ann.get(base, alone.id)).status).toBe(404)
  expect(await (await ann.get(base, used.id)).text()).toBe('same')
})
test('files that waited too long take no room, also when one of two uploads at once is refused', async () => {
  const { ann, base } = await shared({ fileLimits: { file: 200, base: 150 } })
  const old = (await ann.upload(base, 'old.txt', 'x'.repeat(150))).file
  expect((await ann.upload(base, 'new.txt', 'y'.repeat(100))).status).toBe(413)
  vi.useFakeTimers({ now: Date.now() + 25 * 60 * 60 * 1000, toFake: ['Date'] })
  // Refused, so nothing is tidied, and still the old one is not in the way of the next.
  expect((await ann.upload(base, 'large.txt', 'z'.repeat(160))).status).toBe(413)
  const both = await Promise.all(['a', 'b'].map((one) => ann.upload(base, `${one}.txt`, one.repeat(100))))
  expect(both.map(({ status }) => status).toSorted()).toEqual([200, 413])
  expect((await ann.get(base, old.id)).status).toBe(404)
  const kept = both.find(({ status }) => status === 200)?.file
  expect((await (await ann.get(base, kept?.id ?? '')).text()).length).toBe(100)
  expect((await ann.upload(base, 'small.txt', 'x'.repeat(50))).status).toBe(200)
})
test('files go to a bucket if one is set, and edits do not', async () => {
  const objects = new Map<string, Buffer>()
  const server = createServer(async (request, response) => {
    const sent = await buffer(request),
      key = String(request.url)
    if (request.method === 'PUT') objects.set(key, sent)
    if (request.method === 'DELETE') objects.delete(key)
    response.end(request.method === 'GET' ? objects.get(key) : undefined)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  closing.push(() => void server.close())
  const { port } = server.address() as AddressInfo
  const bucket = bucketFrom({
    ...{ S3_BUCKET: 'files', S3_ENDPOINT: `http://127.0.0.1:${port}` },
    ...{ AWS_ACCESS_KEY_ID: 'id', AWS_SECRET_ACCESS_KEY: 'key' },
  })
  const { ann, base, other } = await shared({ bucket })
  const { file } = await ann.upload(base, 'a.txt', 'leaves')
  await ann.edit(base, set([file]))
  // The same content is kept once, whoever adds it.
  await ann.upload(other, 'b.txt', 'leaves')
  expect([...objects.values()].map(String)).toEqual(['leaves'])
  expect(await (await ann.get(base, file.id)).text()).toBe('leaves')
  // Editing the base sends nothing there.
  for (let count = 0; count < 60; count++) await ann.edit(base, set(count % 2 === 0 ? [] : [file]))
  expect(objects.size).toBe(1)
})
test('undo and restore bring a file back after its record, field or table is gone', async () => {
  const { ann, base, papers } = await shared()
  const { file } = await ann.upload(base, 'a.png', png())
  const kept = (await ann.edit(base, set([file]))).body.change
  for (const gone of [
    remove,
    { edit: 'deleteField', table: 'People', field: 'Papers' },
    { edit: 'deleteTable', table: 'People' },
  ]) {
    const { change } = (await ann.edit(base, gone)).body
    expect((await ann.undo(base, change.id)).status, gone.edit).toBe(200)
    expect(await papers()).toEqual([packFile(file)])
  }
  await ann.edit(base, remove)
  const back = { revision: kept.revision, changeId: 'restore-files' }
  expect((await ann.send('POST', `/api/bases/${base}/restore`, back)).status).toBe(200)
  expect(await papers()).toEqual([packFile(file)])
  expect(new Uint8Array(await (await ann.get(base, file.id)).arrayBuffer())).toEqual(png())
})
test('a copy of a base has its own hold on the files in it, and on no others', async () => {
  const { ann, ben, base, papers } = await shared({ role: 'viewer' })
  const { file } = await ann.upload(base, 'a.png', png()),
    old = (await ann.upload(base, 'old.png', png('old'))).file
  await ann.edit(base, set([old]))
  await ann.edit(base, set([{ ...file, name: 'renamed.png' }]))
  const copy = (await ben.send('POST', `/api/bases/${base}/duplicate`, { title: 'Copy' })).body.id
  await ann.send('DELETE', `/api/bases/${base}`)
  expect((await ben.get(base, file.id)).status).toBe(404)
  expect(new Uint8Array(await (await ben.get(copy, file.id)).arrayBuffer())).toEqual(png())
  expect((await ben.get(copy, old.id)).status).toBe(404)
  expect((await ann.get(copy, file.id)).status).toBe(404)
  // The copy can go on using it.
  expect((await ben.edit(copy, set([]))).status).toBe(200)
  expect((await ben.edit(copy, set([file]))).status).toBe(200)
  await ann.send('POST', `/api/bases/${base}/bring-back`)
  expect(await papers()).toEqual([packFile({ ...file, name: 'renamed.png' })])
})
test('a form takes no files from strangers', async () => {
  const { app, ann, base } = await shared()
  const { file } = await ann.upload(base, 'a.png', png())
  await ann.edit(base, { edit: 'addForm', id: 'm_ask', table: 'People', name: 'Ask', open: true })
  const stranger = new Browser(app)
  expect(Object.keys((await stranger.send('GET', `/api/forms/${base}/m_ask`)).body.table.fields)).toEqual(['f_name'])
  const sent = { answers: { f_name: 'Zoe', f_files: [file] } }
  expect((await stranger.send('POST', `/api/forms/${base}/m_ask`, sent)).status).toBe(200)
  const { records } = (await ann.send('GET', `/api/bases/${base}`)).body.base.tables.t_people
  expect(Object.values<Reply>(records).map(({ values }) => values)).toEqual([{ f_name: 'Ada' }, { f_name: 'Zoe' }])
})

/** What an agent with this key can do through MCP. */
async function agent(
  { team, app }: Pick<Awaited<ReturnType<typeof shared>>, 'team' | 'app'>,
  by: Browser,
  edits = true,
) {
  const key = by.who === undefined ? '' : team.agent(by.who, edits)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
      fetch: async (url, init) => app.request(String(url), init as RequestInit),
      requestInit: { headers: { Authorization: `Bearer ${key}` } },
    }),
  )
  closing.push(() => void client.close())
  const content = async (name: string, args: object): Promise<Reply[]> =>
    (await client.callTool({ name, arguments: args as Record<string, unknown> })).content as Reply[]
  const call = async (name: string, args: object) => {
    const { text } = (await content(name, args))[0]
    return text.startsWith('{') ? JSON.parse(text) : text
  }
  return { key, content, call }
}
const base64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString('base64')
test('an agent adds, reads, renames and removes files', async () => {
  const { team, app, ann, base } = await shared()
  const { call, content } = await agent({ team, app }, ann)
  const place = { base, table: 'People', record: 'r_ada', field: 'Papers' }
  const note = { ...place, name: 'note.txt', content: base64('Grüße'), changeId: 'add-the-note' }
  const added = await call('add_file', note)
  expect(added).toMatchObject({ file: { name: 'note.txt', type: 'text/plain', size: 7 } })
  // Sent again, it happens once.
  expect(await call('add_file', note)).toEqual(added)
  const photo = await call('add_file', { ...place, name: 'photo.png', content: base64(png()) })
  const read = async () => (await call('read_records', { base, table: 'People' })).records[0].values.Papers
  expect(await read()).toEqual([added.file, photo.file])
  expect(await call('read_file', { base, file: added.file.id })).toEqual({ file: added.file, text: 'Grüße' })
  expect((await content('read_file', { base, file: photo.file.id }))[1]).toEqual({
    type: 'image',
    data: base64(png()),
    mimeType: 'image/png',
  })
  const { revision } = photo
  const edits = [set([{ ...photo.file, name: 'Ada.png' }])]
  expect(await call('edit_base', { base, revision, says: 'Keep the photo', edits })).toMatchObject({ revision: 4 })
  expect(await read()).toEqual([{ ...photo.file, name: 'Ada.png' }])
  expect((await call('export_csv', { base, table: 'People' })).csv).toBe('Name,Papers\r\nAda,Ada.png\r\n')
  expect((await call('base_history', { base })).changes[2]).toMatchObject({ byName: 'Claude for ann' })
})
test('an agent is held to the same rules about files', async () => {
  const { team, app, ann, ben, base, other } = await shared()
  const { call } = await agent({ team, app }, ann)
  const place = { base, table: 'People', record: 'r_ada', field: 'Papers', name: 'a.txt', content: base64('a') }
  expect(await call('add_file', { ...place, content: 'not base64!' })).toContain('is not base64')
  expect(await call('add_file', { ...place, field: 'Name' })).toContain('Name does not hold files')
  expect(await call('add_file', { ...place, record: 'r_nobody' })).toContain('There is no record')
  expect(await call('add_file', { ...place, content: base64('x'.repeat(8_000_001)) })).toContain('at most 8 MB')
  expect(await call('add_file', { ...place, content: base64('x'.repeat(8_000_000)) })).toMatchObject({ revision: 2 })
  const { file } = await call('add_file', place)
  expect(await call('read_file', { base: other, file: file.id })).toContain('no such file')
  const stranger = await agent({ team, app }, ben)
  expect(await stranger.call('read_file', { base, file: file.id })).toContain('no access')
  expect(await stranger.call('add_file', place)).toContain('no access')
  const reader = await agent({ team, app }, ann, false)
  expect(await reader.call('add_file', place)).toContain('reading only')
  expect(await reader.call('read_file', { base, file: file.id })).toMatchObject({ text: 'a' })
  // A program reads the same over plain HTTP.
  const response = await app.request(`/v1/bases/${base}/files/${file.id}`, {
    headers: { Authorization: `Bearer ${reader.key}` },
  })
  expect(await response.json()).toEqual({ file, text: 'a' })
})
