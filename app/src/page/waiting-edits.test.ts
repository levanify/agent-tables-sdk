/** Edits that are on their way when something happens: nothing that somebody typed may get lost or be done twice. */
import { pretendPeople } from '@agent-access/client/testing'
import type { emptyBase, RawEdit } from '@agent-tables/engine'
import { LiveBase } from '@agent-tables/react'
import { peopleOf } from '@agent-tables/server'
import { expect, test, vi } from 'vitest'
import { closing, newStore, serve } from '../../../packages/server/src/test-server.ts'

type Way = (send: () => Promise<Response>) => Promise<Response>
const lost: Way = () => Promise.reject(new TypeError('Failed to fetch'))
/** The server hears it, and its answer never comes. */
const answerLost: Way = async (send) => {
  await send()
  throw new TypeError('Failed to fetch')
}
function gate() {
  const { promise, resolve } = Promise.withResolvers<void>()
  return { opened: promise, open: resolve }
}

/** Ann and Ben with a base, each on a page of their own, and a network that a test can break. */
async function setUp() {
  closing.push(() => vi.unstubAllGlobals())
  const origin = 'http://localhost:4500',
    people = pretendPeople(peopleOf(origin)),
    studio = people.organization('Studio'),
    database = await newStore(),
    start = () => serve({ people, origin, secret: 'a secret for tests', database })
  const there = { ann: people.person('Ann', studio), ben: people.person('Ben', studio) }
  type Who = keyof typeof there
  const signedOut = new Set<string>()
  let server: Awaited<ReturnType<typeof start>> | undefined = await start()
  const direct = async (who: Who, path: string, init: RequestInit = {}): Promise<Response> => {
    if (server === undefined) throw new TypeError('Failed to fetch')
    const headers = {
      ...(init.headers as Record<string, string>),
      ...(signedOut.has(who) ? {} : { Cookie: there[who].cookie }),
      Origin: origin,
      'Content-Type': 'application/json',
    }
    return server.app.request(path, { ...init, headers })
  }
  /** What happens to the next requests of somebody that change something, one after another. */
  const ways: Record<Who, Way[]> = { ann: [], ben: [] },
    sent: { readonly who: Who; readonly path: string; readonly body: Record<string, unknown> }[] = []
  vi.stubGlobal('fetch', (address: string, init: RequestInit = {}) => {
    const { hostname, pathname, search } = new URL(address),
      who = hostname as Who,
      send = () => direct(who, `${pathname}${search}`, init)
    if (init.method !== 'POST') return send()
    sent.push({ who, path: pathname.split('/').at(-1) ?? '', body: JSON.parse(String(init.body)) })
    return (ways[who].shift() ?? ((go) => go()))(send)
  })
  /** What arrives over the open line waits here while it is held. */
  const held: Record<Who, (() => void)[] | undefined> = { ann: undefined, ben: undefined },
    lines = new Set<Line>()
  /** As in a browser: it connects again by itself, and says what it had last, but not after an answer such as 401. */
  class Line {
    static readonly CLOSED = 2
    readyState = 0
    onopen: (() => void) | undefined
    onmessage: ((event: { data: string }) => void) | undefined
    onerror: (() => void) | undefined
    readonly who: Who
    readonly #path: string
    #last: string | undefined
    #stop = new AbortController()
    constructor(address: string) {
      const { hostname, pathname, search } = new URL(address)
      this.who = hostname as Who
      this.#path = `${pathname}${search}`
      lines.add(this)
      void this.#connect()
    }
    async #connect(): Promise<void> {
      if (this.readyState === 2) return
      this.#stop = new AbortController()
      const { signal } = this.#stop
      try {
        const headers = this.#last === undefined ? {} : { 'Last-Event-ID': this.#last },
          response = await direct(this.who, this.#path, { signal, headers })
        if (this.#isClosed()) return
        if (!response.ok) {
          this.readyState = 2
          this.onerror?.()
          return
        }
        this.readyState = 1
        this.onopen?.()
        const words = new TextDecoder()
        let rest = ''
        const reader = response.body?.getReader()
        signal.addEventListener('abort', () => void reader?.cancel().catch(() => undefined))
        for (let part = await reader?.read(); part?.value !== undefined; part = await reader?.read()) {
          const events = `${rest}${words.decode(part.value, { stream: true })}`.split('\n\n')
          rest = events.pop() ?? ''
          for (const event of events) this.#take(event)
        }
      } catch {}
      if (this.#isClosed()) return
      this.readyState = 0
      this.onerror?.()
      setTimeout(() => void this.#connect(), 50)
    }
    readonly #isClosed = () => this.readyState === 2
    #take(event: string): void {
      const data = /^data: (.*)$/m.exec(event)?.[1],
        id = /^id: (.*)$/m.exec(event)?.[1]
      if (data === undefined) return
      const arrive = () => {
        this.#last = id ?? this.#last
        if (this.readyState !== 2) this.onmessage?.({ data })
      }
      const waiting = held[this.who]
      if (waiting === undefined) arrive()
      else waiting.push(arrive)
    }
    drop(): void {
      this.#stop.abort()
    }
    close(): void {
      this.readyState = 2
      this.#stop.abort()
      lines.delete(this)
    }
  }
  vi.stubGlobal('EventSource', Line)

  const post = async (who: Who, path: string, body: object) =>
    (await direct(who, path, { method: 'POST', body: JSON.stringify(body) })).json()
  const { id } = await post('ann', '/api/bases', { title: 'Work' })
  const page = async (who: Who) => {
    const live = await LiveBase.open(id, `http://${who}`)
    closing.push(live.close)
    return live
  }
  await post('ann', `/api/bases/${id}/sharing`, { principal: there.ben.in(studio), role: 'editor' })
  const ann = await page('ann')
  ann.edit(
    [
      { edit: 'addTable', id: 't_jobs', name: 'Jobs', fields: [{ id: 'f_name', name: 'Name', kind: 'text' }] },
      { edit: 'addTable', id: 't_other', name: 'Other', fields: [{ id: 'f_o', name: 'Name', kind: 'text' }] },
      { edit: 'addRecords', table: 'Jobs', records: [{ id: 'r_1', values: { Name: 'Roof' } }] },
    ],
    'Set up',
  )
  await vi.waitFor(() => expect(ann.view().waiting).toBe(0))
  sent.length = 0
  return {
    ...{ ann, page, sent, ways },
    /** All jobs on the server, by their record. */
    kept: async (table = 't_jobs') => {
      const { base } = await (await direct('ann', `/api/bases/${id}`)).json()
      return namesIn(base, table)
    },
    /** What was done, the newest first. */
    history: async (): Promise<readonly string[]> => {
      const { changes } = await (await direct('ann', `/api/bases/${id}/history`)).json()
      return changes.map(({ says }: { says: string }) => says)
    },
    stop: async () => {
      await server?.close()
      server = undefined
      for (const line of lines) line.drop()
    },
    start: async () => {
      server = await start()
    },
    signOut: (who: Who) => signedOut.add(who),
    signIn: (who: Who) => signedOut.delete(who),
    hold: (who: Who) => {
      held[who] = []
      return () => {
        const waiting = held[who] ?? []
        held[who] = undefined
        for (const arrive of waiting) arrive()
      }
    },
    share: (role: string | null) =>
      direct('ann', `/api/bases/${id}/sharing`, {
        method: role === null ? 'DELETE' : 'POST',
        body: JSON.stringify({ principal: there.ben.in(studio), ...(role === null ? {} : { role }) }),
      }),
  }
}
const namesIn = ({ tables }: typeof emptyBase, table = 't_jobs') =>
  Object.fromEntries(
    Object.values(tables[table]?.records ?? {}).map(({ id, values }) => [id, Object.values(values)[0]]),
  )
const shown = (live: LiveBase, table?: string) => namesIn(live.view().base, table)
const add = (record: string, name: string, table = 't_jobs'): RawEdit => ({
  ...{ edit: 'addRecords', table },
  records: [{ id: record, values: { Name: name } }],
})
const write = (record: string, name: string): RawEdit => ({
  ...{ edit: 'setValues', table: 't_jobs' },
  records: [{ id: record, values: { Name: name } }],
})
const saved = (live: LiveBase) => vi.waitFor(() => expect(live.view().waiting).toBe(0), 10_000)

test('an edit whose request never arrives is shown at once, and sent again until it is saved, in order', async () => {
  const { ann, ways, kept, sent, history } = await setUp()
  ways.ann.push(lost, lost)
  ann.edit([add('r_2', 'Door')], 'Add a door')
  ann.edit([write('r_2', 'Red door')], 'Paint it')
  ann.edit([write('r_1', 'New roof')], 'Mend it')
  expect(shown(ann)).toEqual({ r_1: 'New roof', r_2: 'Red door' })
  expect(ann.view().waiting).toBe(3)
  await vi.waitFor(() => expect(ann.view().connected).toBe(false))
  expect(await kept()).toEqual({ r_1: 'Roof' })
  await saved(ann)
  expect(await kept()).toEqual({ r_1: 'New roof', r_2: 'Red door' })
  expect(sent.map(({ body }) => body.says)).toEqual([
    ...['Add a door', 'Add a door', 'Add a door'],
    ...['Paint it', 'Mend it'],
  ])
  expect(new Set(sent.map(({ body }) => body.changeId)).size).toBe(3)
  expect((await history()).slice(0, 3)).toEqual(['Mend it', 'Paint it', 'Add a door'])
  expect(ann.view().notices).toEqual([])
})
test('a listener that throws stops no edit, neither now nor while it is sent again', async () => {
  const { ann, ways, kept } = await setUp(),
    seen: unknown[] = [],
    see = (error: unknown) => seen.push(error)
  const others = process.listeners('unhandledRejection')
  process.removeAllListeners('unhandledRejection').on('unhandledRejection', see)
  closing.push(() => {
    process.removeAllListeners('unhandledRejection')
    for (const other of others) process.on('unhandledRejection', other)
  })
  ways.ann.push(lost, lost)
  const stop = ann.subscribe(() => {
    throw new Error('A listener failed')
  })
  expect(() => ann.edit([add('r_2', 'Door')], 'Add a door')).toThrow('A listener failed')
  await saved(ann)
  stop()
  ann.edit([write('r_2', 'Red door')], 'Paint it')
  await saved(ann)
  expect(await kept()).toEqual({ r_1: 'Roof', r_2: 'Red door' })
  // Nobody waited for these, and still they are seen.
  expect(new Set(seen.map(String))).toEqual(new Set(['Error: A listener failed']))
})
test('without a connection a promise rejects with the error of fetch', async () => {
  const { ann, ways } = await setUp(),
    failed = new TypeError('Failed to fetch')
  ways.ann.push(() => Promise.reject(failed))
  expect(await ann.watch('t_jobs', 'r_1', true).catch((error: unknown) => error)).toBe(failed)
})
test('an edit that the server took, but whose answer got lost, is done once and can be undone', async () => {
  const { ann, ways, kept, sent, history } = await setUp()
  ways.ann.push(answerLost)
  ann.edit([add('r_2', 'Door')], 'Add a door')
  await saved(ann)
  await vi.waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[0]?.body).toEqual(sent[1]?.body)
  expect((await history()).filter((says) => says === 'Add a door')).toHaveLength(1)
  await ann.undo()
  expect(await kept()).toEqual({ r_1: 'Roof' })
  expect(shown(ann)).toEqual({ r_1: 'Roof' })
  await ann.redo()
  expect(await kept()).toEqual({ r_1: 'Roof', r_2: 'Door' })
  expect([ann.view().canUndo, ann.view().canRedo, ann.view().notices]).toEqual([true, false, []])
})
test('an edit comes over the open line before its answer, and stays there once', async () => {
  const { ann, ways, kept, sent } = await setUp(),
    { opened, open } = gate()
  ways.ann.push(async (send) => {
    const response = await send()
    await opened
    return response
  })
  ann.edit([add('r_2', 'Door')], 'Add a door')
  ann.edit([write('r_2', 'Red door')], 'Paint it')
  // It is known already, and still nothing else is sent before the answer.
  await vi.waitFor(() => expect(ann.view().waiting).toBe(1))
  expect(shown(ann)).toEqual({ r_1: 'Roof', r_2: 'Red door' })
  expect(sent).toHaveLength(1)
  open()
  await saved(ann)
  expect(shown(ann)).toEqual({ r_1: 'Roof', r_2: 'Red door' })
  expect(await kept()).toEqual({ r_1: 'Roof', r_2: 'Red door' })
  // Both can be undone, the last one first.
  await ann.undo()
  expect(shown(ann)).toEqual({ r_1: 'Roof', r_2: 'Door' })
  await ann.undo()
  expect(shown(ann)).toEqual({ r_1: 'Roof' })
})
test('the answer comes before a change of somebody else that was first, and waits for it', async () => {
  const { ann, page, hold, sent, kept } = await setUp(),
    ben = await page('ben'),
    release = hold('ann')
  ben.edit([add('r_ben', 'By Ben')], 'Ben adds')
  await saved(ben)
  ann.edit([add('r_ann', 'By Ann')], 'Ann adds')
  ann.edit([write('r_ann', 'Again by Ann')], 'Ann writes')
  await vi.waitFor(() => expect(sent.filter(({ who }) => who === 'ann')).toHaveLength(1))
  await new Promise((done) => setTimeout(done, 300))
  // Nothing is out of order meanwhile, and what Ann wrote still shows.
  expect(sent.filter(({ who }) => who === 'ann')).toHaveLength(1)
  expect(ann.view().waiting).toBe(2)
  expect(shown(ann)).toEqual({ r_1: 'Roof', r_ann: 'Again by Ann' })
  release()
  await saved(ann)
  expect(shown(ann)).toEqual({ r_1: 'Roof', r_ben: 'By Ben', r_ann: 'Again by Ann' })
  expect(await kept()).toEqual(shown(ann))
})
test('of two edits that wait, the first is refused: it goes, with the reason, and the second is saved', async () => {
  const { ann, page, hold, kept } = await setUp(),
    ben = await page('ben')
  const release = hold('ben')
  ann.edit([{ edit: 'deleteTable', table: 't_jobs' }], 'Delete jobs')
  await saved(ann)
  // Ben does not know yet that the table is gone.
  expect(ben.edit([write('r_1', 'Late')], 'Write late')).toBeUndefined()
  expect(ben.edit([add('r_new', 'Kept', 't_other')], 'Add another')).toBeUndefined()
  await vi.waitFor(() => expect(ben.view().notices).toHaveLength(1))
  expect(ben.view().notices[0]?.message).toMatch(/^“Write late” was taken back\. ./)
  release()
  await saved(ben)
  expect(shown(ben, 't_other')).toEqual({ r_new: 'Kept' })
  expect(await kept('t_other')).toEqual({ r_new: 'Kept' })
  expect(ben.view().base.tables.t_jobs).toBeUndefined()
  // Only what was saved can be undone.
  await ben.undo()
  expect([shown(ben, 't_other'), ben.view().canUndo]).toEqual([{}, false])
})
test('the server restarts: what was typed meanwhile and what others did come together', async () => {
  const { ann, page, stop, start, kept, history } = await setUp(),
    ben = await page('ben')
  await stop()
  ann.edit([add('r_ann', 'By Ann')], 'Ann adds')
  ann.edit([write('r_ann', 'Again by Ann')], 'Ann writes')
  ben.edit([add('r_ben', 'By Ben')], 'Ben adds')
  await vi.waitFor(() => expect([ann.view().connected, ben.view().connected]).toEqual([false, false]))
  expect([ann.view().waiting, ben.view().waiting]).toEqual([2, 1])
  await start()
  await Promise.all([saved(ann), saved(ben)])
  const all = { r_1: 'Roof', r_ann: 'Again by Ann', r_ben: 'By Ben' }
  await vi.waitFor(() => expect([shown(ann), shown(ben)]).toEqual([all, all]))
  expect(await kept()).toEqual(all)
  await vi.waitFor(() => expect([ann.view().connected, ben.view().connected]).toEqual([true, true]))
  expect((await history()).filter((says) => /^(Ann|Ben) /.test(says))).toHaveLength(3)
})
test('whoever is signed out sees it, sends nothing more and can write nothing new', async () => {
  const { ann, signOut, sent, kept } = await setUp()
  signOut('ann')
  ann.edit([add('r_2', 'Door')], 'Add a door')
  ann.edit([write('r_2', 'Red door')], 'Paint it')
  await vi.waitFor(() => expect(ann.view().closed).toBe('signed_out'))
  expect(ann.edit([write('r_1', 'More')], 'More')?.message).toBe('This base is no longer open here')
  // What was typed is still there to read, and counts as not saved.
  expect([ann.view().waiting, shown(ann)]).toEqual([2, { r_1: 'Roof', r_2: 'Red door' }])
  await new Promise((done) => setTimeout(done, 1_200))
  expect(sent).toHaveLength(1)
  await ann.undo()
  expect(sent).toHaveLength(1)
  expect(await kept().catch(() => 'no answer')).toEqual('no answer')
})
test('somebody who loses the base while an edit is on its way hears why', async () => {
  const { page, share, ways } = await setUp(),
    ben = await page('ben'),
    { opened, open } = gate(),
    over = gate()
  ways.ben.push(async (send) => {
    await opened
    return send().finally(over.open)
  })
  ben.edit([add('r_2', 'Door')], 'Add a door')
  await share(null)
  await vi.waitFor(() => expect(ben.view().closed).toBe('no_access'))
  open()
  await over.opened
  expect(ben.edit([add('r_3', 'Wall')], 'Add a wall')?.message).toBe('This base is no longer open here')
  await vi.waitFor(() => expect(ben.view().waiting).toBe(0))
  expect(ben.view().notices.map(({ message }) => message)).toEqual([
    '“Add a door” was taken back. There is no such base, or you have no access to it',
  ])
})
test('a page that closes finishes the request it has begun, and a page that opens again has what was saved', async () => {
  const { ann, page, ways, kept, sent } = await setUp(),
    { opened, open } = gate()
  ways.ann.push(async (send) => {
    await opened
    return send()
  })
  ann.edit([add('r_2', 'Door')], 'Add a door')
  expect(ann.view().waiting).toBe(1)
  ann.close()
  open()
  await vi.waitFor(async () => expect(await kept()).toEqual({ r_1: 'Roof', r_2: 'Door' }))
  const again = await page('ann')
  expect([shown(again), again.view().waiting]).toEqual([{ r_1: 'Roof', r_2: 'Door' }, 0])
  expect(sent).toHaveLength(1)
})
test('undo waits for what is on its way, and is done once even when its answer gets lost', async () => {
  const { ann, ways, kept, sent, history } = await setUp()
  ways.ann.push(lost)
  ann.edit([add('r_2', 'Door')], 'Add a door')
  expect(ann.view().canUndo).toBe(true)
  // The second undo is asked for before the first is done.
  const undone = [ann.undo(), ann.undo()]
  await vi.waitFor(() => expect(sent.map(({ path }) => path)).toContain('undo'), 5_000)
  await Promise.all(undone)
  expect(sent.map(({ path }) => path)).toEqual(['changes', 'changes', 'undo', 'undo'])
  expect(await kept()).toEqual({})
  expect([ann.view().canUndo, ann.view().canRedo]).toEqual([false, true])
  const before = (await history()).length
  ways.ann.push(answerLost)
  await ann.redo()
  expect((await history()).length).toBe(before + 1)
  // A new edit ends what can be done again.
  ann.edit([add('r_9', 'Wall')], 'Add a wall')
  expect(ann.view().canRedo).toBe(false)
  await saved(ann)
})
test('what comes back from the trash comes after the edits before it, and can be undone', async () => {
  const { ann, ways, kept } = await setUp()
  ann.edit([{ edit: 'deleteRecords', table: 't_jobs', records: ['r_1'] }], 'Delete')
  await saved(ann)
  const { items } = await ann.trash()
  ways.ann.push(lost)
  ann.edit([add('r_2', 'Door')], 'Add a door')
  expect(await ann.bringBack(items.map(({ item }) => item))).toEqual([])
  expect(ann.view().waiting).toBe(0)
  expect(await kept()).toEqual({ r_1: 'Roof', r_2: 'Door' })
  expect(shown(ann)).toEqual({ r_1: 'Roof', r_2: 'Door' })
  await ann.undo()
  expect(shown(ann)).toEqual({ r_2: 'Door' })
})
test('an answer that says to wait is no refusal: the edit is sent again', async () => {
  const { ann, ways, kept } = await setUp()
  const answer = (status: number) => () => Promise.resolve(Response.json({ message: 'Later' }, { status }))
  ways.ann.push(answer(429), answer(503))
  ann.edit([add('r_2', 'Door')], 'Add a door')
  await saved(ann)
  expect(await kept()).toEqual({ r_1: 'Roof', r_2: 'Door' })
  expect(ann.view().notices).toEqual([])
})
test('an answer that breaks off is no refusal: the edit is sent again, and done once', async () => {
  const { ann, ways, kept, history } = await setUp()
  const brokenOff: Way = async (send) => {
    await send()
    return new Response('{"change":{"id', { status: 200 })
  }
  ways.ann.push(brokenOff)
  ann.edit([add('r_2', 'Door')], 'Add a door')
  await saved(ann)
  expect(ann.view().notices).toEqual([])
  await ann.undo()
  expect([await kept(), shown(ann)]).toEqual([{ r_1: 'Roof' }, { r_1: 'Roof' }])
  expect((await history()).filter((says) => says === 'Add a door')).toHaveLength(1)
})
test('whoever leaves the base while several edits wait finds all of them again', async () => {
  const { ann, page, ways, kept } = await setUp(),
    { opened, open } = gate()
  ways.ann.push(async (send) => {
    await opened
    return send()
  })
  ann.edit([add('r_2', 'Door')], 'Add a door')
  ann.edit([write('r_2', 'Red door')], 'Paint it')
  ann.edit([add('r_3', 'Wall')], 'Add a wall')
  ann.close()
  open()
  await vi.waitFor(async () => expect(await kept()).toEqual({ r_1: 'Roof', r_2: 'Red door', r_3: 'Wall' }), 4_000)
  expect(shown(await page('ann'))).toEqual({ r_1: 'Roof', r_2: 'Red door', r_3: 'Wall' })
})
test('the page is connected again once a lost request got through', async () => {
  const { ann, ways } = await setUp()
  ways.ann.push(lost)
  ann.edit([add('r_2', 'Door')], 'Add a door')
  await vi.waitFor(() => expect(ann.view().connected).toBe(false))
  await saved(ann)
  await vi.waitFor(() => expect(ann.view().connected).toBe(true), 3_000)
})
test('an edit that is saved while an undo is on its way can be undone too', async () => {
  const { ann, ways } = await setUp(),
    { opened, open } = gate()
  ann.edit([add('r_2', 'Door')], 'Add a door')
  await saved(ann)
  ways.ann.push(async (send) => {
    await opened
    return send()
  })
  const undone = ann.undo()
  await new Promise((done) => setTimeout(done, 50))
  ann.edit([add('r_3', 'Wall')], 'Add a wall')
  await vi.waitFor(() => expect(ann.view().waiting).toBe(0))
  open()
  await undone
  await vi.waitFor(() => expect(shown(ann)).toEqual({ r_1: 'Roof', r_3: 'Wall' }))
  await ann.undo()
  expect(shown(ann)).toEqual({ r_1: 'Roof' })
})
