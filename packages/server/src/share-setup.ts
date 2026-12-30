import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Pretender } from '@agent-access/client/testing'
import { type Base, fieldsOf, type RawEdit, recordsOf } from '@agent-tables/engine'
import { afterEach, expect } from 'vitest'
import { z } from 'zod'
import type { Clock } from './clock.ts'
import { crew } from './crew.ts'
import { type Ai, createTables, type MapTiles } from './index.ts'

const origin = 'http://localhost:4500'
export const second = 1_000,
  minute = 60 * second,
  hour = 60 * minute
export const closing: (() => void)[] = []
afterEach(() => {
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
  pass(milliseconds: number): void {
    const end = this.#now + milliseconds
    for (;;) {
      const [next] = [...this.#waiting].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)
      if (next === undefined) break
      this.#waiting.delete(next)
      this.#now = Math.max(this.#now, next.at)
      next.wake()
    }
    this.#now = end
  }
}
export const said = z.looseObject({ message: z.string().optional() })
export type Said = z.output<typeof said>

/** For tests: a server that can be started again on the same file. Ann has a base with people in it. */
export async function setUp({
  sendTo = [],
  ai,
  maps,
  proxies = 0,
}: {
  readonly sendTo?: readonly string[]
  readonly ai?: Ai
  readonly maps?: MapTiles
  readonly proxies?: number
} = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'agent-tables-'))
  closing.push(() => rmSync(folder, { recursive: true }))
  const team = crew(origin),
    there: Record<string, Pretender> = {}
  const enter = (name: string) => (there[name] ??= team.join(name)),
    cookieOf = (name: string) => there[name]?.cookie ?? ''
  enter('ann')
  const clock = new TestClock(),
    open = (secret = 'a secret for tests') =>
      createTables({
        people: team.people,
        database: join(folder, 'test.db'),
        origin,
        sendTo,
        ai,
        maps,
        proxies,
        clock,
        secret,
      })
  let tables = open(),
    turn = 0
  closing.push(() => tables.close())
  const raw = (method: string, path: string, headers: Record<string, string> = {}, body?: BodyInit) =>
    tables.app.request(path, {
      method,
      headers: { Origin: origin, ...headers },
      ...(body === undefined ? {} : { body }),
    })
  const send = async (method: string, path: string, body?: unknown, who = 'ann') => {
    const response = await raw(
      method,
      path,
      { Cookie: cookieOf(who), 'Content-Type': 'application/json' },
      body === undefined ? undefined : JSON.stringify(body),
    )
    return { status: response.status, body: said.parse(await response.json()) }
  }
  /** The answer, or a failed test with the reason. */
  const ok = async (method: string, path: string, body?: unknown, who = 'ann'): Promise<Said> => {
    const reply = await send(method, path, body, who)
    if (reply.status !== 200) throw new Error(`${reply.status} ${reply.body.message}`)
    return reply.body
  }
  const make = async (title: string, who = 'ann') => String((await ok('POST', '/api/bases', { title }, who)).id)
  const change = async (base: string, edits: readonly RawEdit[], who = 'ann') => {
    const { revision } = await ok('GET', `/api/bases/${base}`, undefined, who)
    const sent = { changeId: `change-${++turn}`, baseRevision: revision, session: 'session-1', says: 'Test', edits }
    return send('POST', `/api/bases/${base}/changes`, sent, who)
  }
  const edit = async (base: string, ...edits: readonly RawEdit[]) => {
    const { status, body } = await change(base, edits)
    if (status !== 200) throw new Error(body.message ?? '')
    return z.object({ change: z.looseObject({ id: z.string() }) }).parse(body).change.id
  }
  const read = async (base: string, who = 'ann') =>
    (await ok('GET', `/api/bases/${base}`, undefined, who)) as unknown as { base: Base; revision: number }
  const sales = await make('Sales')
  await edit(
    sales,
    {
      edit: 'addTable',
      id: 't_people',
      name: 'People',
      fields: [
        { id: 'f_name', name: 'Name', kind: 'text' },
        { id: 'f_deal', name: 'Deal', kind: 'number' },
        { id: 'f_secret', name: 'Secret', kind: 'text' },
        { id: 'f_photo', name: 'Photo', kind: 'files' },
        { id: 'f_scan', name: 'Scan', kind: 'files' },
      ],
    },
    {
      edit: 'addRecords',
      table: 'People',
      records: [
        { id: 'r_ada', values: { Name: 'Ada', Deal: 5, Secret: 'hush' } },
        { id: 'r_bob', values: { Name: 'Bob', Deal: 1, Secret: 'quiet' } },
      ],
    },
    {
      edit: 'addView',
      id: 'v_big',
      table: 'People',
      name: 'Big deals',
      kind: 'grid',
      filter: { rules: [{ field: 'Deal', test: 'more', value: 2 }] },
      hidden: ['Secret', 'Scan'],
    },
  )
  return {
    clock,
    raw,
    send,
    ok,
    make,
    change,
    edit,
    read,
    sales,
    /** The records of a table as text, in order. */
    rows: async (base: string, table: string) => {
      const found = Object.values((await read(base)).base.tables).find(({ name }) => name === table)
      if (found === undefined) return undefined
      return recordsOf(found).map((row) =>
        fieldsOf(found)
          .map(({ id }) => row.values[id] ?? '')
          .join('|'),
      )
    },
    restart: (secret?: string) => {
      void tables.close()
      tables = open(secret)
    },
    team,
    cookieOf,
    invite: async (name: string, role: string | null, base = sales, by = 'ann') => {
      const them = enter(name)
      expect(await team.share(tables.app, cookieOf(by), base, them, role)).toBe(200)
    },
    /** What an agent gets that acts for this person. */
    agent: async (who = 'ann', edits = true, publishes = edits) => {
      const key = team.agent(enter(who), edits, publishes)
      return async (method: string, path: string, body?: unknown) => {
        const response = await raw(
          method,
          `/v1${path}`,
          { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body === undefined ? undefined : JSON.stringify(body),
        )
        return { status: response.status, body: said.parse(await response.json()) }
      }
    },
  }
}
export type Server = Awaited<ReturnType<typeof setUp>>
