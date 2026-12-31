/** Databases that a program has put something of its own around, through what others use of the server. */
import { setTimeout as pause } from 'node:timers/promises'
import { testDatabase } from '@agent-kit/database/testing'
import { expect, test } from 'vitest'
import { crew } from './crew.ts'
import { createTables, openStore, type Settings } from './index.ts'
import { closing } from './test-server.ts'

const origin = 'http://localhost:4500'
type Given = Settings['database']
type Opened = Awaited<ReturnType<typeof openStore>>
async function store(): Promise<Opened> {
  const { url, remove } = await testDatabase()
  closing.push(remove)
  return await openStore({ url })
}
async function setUp(database: Given) {
  const team = crew(origin),
    ann = team.join('ann'),
    tables = createTables({ database, origin, people: team.people })
  let isClosed = false
  const close = async () => {
    if (isClosed) return
    isClosed = true
    await tables.close()
  }
  closing.push(close)
  const send = async (method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
    await tables.app.request(path, {
      method,
      headers: { Cookie: ann.cookie, Origin: origin, ...headers },
      ...(body !== undefined && { body }),
    })
  const ask = async (method: string, path: string, body?: object) => {
    const type = { 'Content-Type': 'application/json' },
      response = await send(method, `/api/bases${path}`, type, body && JSON.stringify(body))
    return { status: response.status, said: await response.json() }
  }
  let edits = 0
  const change = async (base: string, edit: object, baseRevision: number) =>
    await ask('POST', `/${base}/changes`, {
      ...{ changeId: `change-${++edits}`, baseRevision, session: 'session-1', says: 'Edit' },
      edits: [edit],
    })
  /** Makes a base with a table, and says what is kept of it. */
  const work = async (title: string) => {
    const { status, said } = await ask('POST', '', { title })
    if (status !== 200) return { status, said }
    const fields = [{ id: 'f_1', name: 'Name', kind: 'text' }]
    await change(said.id, { edit: 'addTable', id: 't_1', name: 'Jobs', fields }, 0)
    const { base } = (await ask('GET', `/${said.id}`)).said
    return Object.values<{ name: string }>(base.tables).map(({ name }) => name)
  }
  return { ask, send, change, work, close }
}
/** As a program for 0.10 may have it: no `query`, and each call goes through it. */
function around(db: Opened) {
  const calls: string[] = []
  const given: Given = {
    all: (text, values) => {
      calls.push('all')
      return db.all(text, values)
    },
    one: (text, values) => {
      calls.push('one')
      return db.one(text, values)
    },
    run: (text, values) => {
      calls.push('run')
      return db.run(text, values)
    },
    transaction: (work, options) => {
      calls.push('transaction')
      return db.transaction(work, options)
    },
    close: () => {
      calls.push('close')
      return db.close()
    },
  }
  return { given, calls }
}

test("an object of the program's own around the database is used, and closed at the end", async () => {
  const { given, calls } = around(await store()),
    { ask, send, work, close } = await setUp(given)
  expect(await work('Studio')).toEqual(['Jobs'])
  const { id } = (await ask('GET', '')).said.bases[0]
  const sent = await send('POST', `/api/bases/${id}/files`, { 'X-File-Name': 'a.txt' }, 'leaf')
  const { file } = await sent.json()
  expect(await (await send('GET', `/api/bases/${id}/files/${file.id}`)).text()).toBe('leaf')
  expect(new Set(calls)).toEqual(new Set(['all', 'one', 'run', 'transaction']))
  await close()
  expect(calls.filter((call) => call === 'close')).toHaveLength(1)
  expect(calls.at(-1)).toBe('close')
})
test('a function that is replaced while the server runs is called from then on, and put back no longer', async () => {
  const db = await store(),
    { work } = await setUp(db),
    { transaction } = db
  expect(await work('Before')).toEqual(['Jobs'])
  let count = 0
  db.transaction = (work, options) => {
    count++
    return transaction(work, options)
  }
  expect(await work('During')).toEqual(['Jobs'])
  const then = count
  expect(then).toBeGreaterThan(0)
  db.transaction = transaction
  expect(await work('After')).toEqual(['Jobs'])
  expect(count).toBe(then)
})
test('what the program throws ends one request and not the server, and nothing of it is saved', async () => {
  const db = await store(),
    { given } = around(db),
    { ask, work } = await setUp({ ...given, transaction: (work, options) => given.transaction(fail(work), options) })
  let isBroken = true
  function fail<T, Sql>(work: (sql: Sql) => Promise<T>) {
    return async (sql: Sql) => {
      const done = await work(sql)
      if (isBroken) throw new Error('The disk of the program is full')
      return done
    }
  }
  expect(await work('Studio')).toMatchObject({ status: 500, said: { refused: 'broken' } })
  isBroken = false
  expect((await ask('GET', '')).said).toMatchObject({ bases: [] })
  expect(await work('Studio')).toEqual(['Jobs'])
})
test('a program can try a transaction again, and the edit is there once', async () => {
  const db = await store(),
    { given } = around(db)
  let failures = 0
  const again: Given['transaction'] = async (work, options) => {
    try {
      return await given.transaction(async (sql) => {
        const done = await work(sql)
        if (failures++ % 2 === 0) throw Object.assign(new Error('Try again'), { code: '40001' })
        return done
      }, options)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === '40001') return again(work, options)
      throw error
    }
  }
  const { ask, work } = await setUp({ ...given, transaction: again })
  expect(await work('Studio')).toEqual(['Jobs'])
  expect(failures).toBeGreaterThan(1)
  expect((await ask('GET', '')).said.bases).toHaveLength(1)
})
test('a refusal takes back its transaction, and edits at the same moment go one after another', async () => {
  const { given } = around(await store()),
    { ask, change } = await setUp(given),
    { id } = (await ask('POST', '', { title: 'Studio' })).said
  const name = { id: 'f_1', name: 'Name', kind: 'text' }
  const add = (at: number) => change(id, { edit: 'addTable', id: `t_${at}`, name: `Table ${at}`, fields: [name] }, 0)
  const all = await Promise.all([1, 2, 3, 4].map(add))
  expect(all.map(({ status }) => status)).toEqual([200, 200, 200, 200])
  expect((await change(id, { edit: 'deleteTable', table: 'Nothing' }, 4)).status).toBe(404)
  const { base, revision } = (await ask('GET', `/${id}`)).said
  expect([Object.keys(base.tables).length, revision]).toEqual([4, 4])
})
test('what is missing is said at once, and nothing goes on without anybody who waits', async () => {
  const lost: unknown[] = [],
    see = (error: unknown) => lost.push(error)
  process.on('unhandledRejection', see)
  closing.push(() => process.off('unhandledRejection', see))
  const db = await store(),
    { transaction: _transaction, close: _close, ...rest } = around(db).given
  closing.push(() => db.close())
  const start = (database: unknown) => () =>
    createTables({ database: database as Given, origin, people: crew(origin).people })
  expect(start(rest)).toThrow(
    'The `database` for Agent Tables has no transaction, close. Give it what `openStore` gives',
  )
  expect(start(undefined)).toThrow('has no all, one, run, transaction, close')
  await pause(50)
  expect(lost).toEqual([])
})
