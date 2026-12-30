import type { People } from '@agent-access/client'
import {
  broughtIn,
  type Change,
  type Done,
  find,
  flatView,
  type Incoming,
  incomingCsv,
  inOrder,
  isRefusal,
  type Json,
  type Refusal,
  refuse,
  type Source,
  tableFrom,
} from '@agent-tables/engine'
import { z } from 'zod'
import { isQuiet } from './ai.ts'
import type { Author, Bases } from './bases.ts'
import type { Clock } from './clock.ts'
import type { Files } from './files.ts'
import { Limits } from './limits.ts'
import { mayPassOn, viewToPassOn } from './passing-on.ts'
import { type Actor, personOf } from './people.ts'
import type { Store } from './store.ts'
import { newId } from './tokens.ts'

/** Changes that come within this time are one update. */
const settles = 2_000,
  /** A busy base is copied at most this often, and less often if that takes long. */
  shortestGap = 5_000,
  /** A view can change without an edit, as with a filter for "today". */
  looksAgain = 60 * 60_000,
  /** Looks at the clock at least this often, in case it was set or the machine slept. */
  lookEvery = 60_000,
  /** So that something that keeps failing cannot take all the time there is. */
  shortestWait = 100,
  mostAtOnce = 4,
  mostInBase = 50,
  /** In a minute, for each base. */
  mostAsks = 30,
  /** How often one sync may set itself off again through others. */
  mostRounds = 3
const minutes = z.int().min(15).max(1_440)
const address = z.url({ protocol: /^https?$/ }).max(2_000)
const origin = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('view'), base: z.string(), table: z.string(), view: z.string() }),
  z.object({ kind: z.literal('csv'), url: z.string(), match: z.string().optional(), minutes }),
])
type Origin = z.output<typeof origin>
export const fromView = z
  .strictObject({
    base: z.string().describe('The ID of another base that this person can open'),
    table: z.string().describe('The ID or name of its table'),
    view: z.string().describe('The ID or name of the view. What it hides and filters out stays there'),
  })
  .describe('Fill the table from a view of another base')
export const fromCsv = z
  .strictObject({
    url: address.describe('An address that gives CSV with headings in the first line. SEND_TO has to allow its host'),
    match: z
      .string()
      .min(1)
      .max(200)
      .optional()
      .describe('The column that tells the records apart. The first one if left out'),
    minutes: minutes
      .optional()
      .describe('How often it is read, from 15 minutes to 1440, which is a day. 60 if left out'),
  })
  .describe('Fill the table from a CSV address')
export const syncAsked = {
  name: z.string().trim().min(1).max(200).describe('The name of the new table'),
  view: fromView.optional(),
  csv: fromCsv.optional(),
  keeps: z.boolean().optional().describe('Keep records here that are gone there. They are deleted if left out'),
}
export const syncChanged = {
  view: fromView.optional(),
  csv: fromCsv.partial().optional(),
  keeps: syncAsked.keeps,
}
type Asked = z.output<z.ZodObject<typeof syncAsked>>
type Changed = z.output<z.ZodObject<typeof syncChanged>>

const row = z.object({
  base: z.string(),
  in_table: z.string(),
  person: z.string(),
  source: z.string(),
  next: z.number().nullable(),
  updated: z.string().nullable(),
  problem: z.string().nullable(),
})
type Row = z.output<typeof row>
const originIn = ({ source }: Row): Origin => origin.parse(JSON.parse(source))
const keyOf = ({ base, in_table }: Pick<Row, 'base' | 'in_table'>): string => `${base} ${in_table}`
/** What a source holds now, and what to call it. */
interface Read {
  readonly incoming: Incoming
  readonly name: string
}
const author: Author = { by: 'sync', byName: 'Sync', via: 'sync', session: 'sync' }

/**
 * Tables that are filled from elsewhere: from a view of another base here, or from a CSV address. A base only says
 * that and what the source is called. Where exactly it is, which can be a secret, and in whose name it is read
 * are in a table of their own.
 */
export class Syncs {
  readonly #store: Store
  readonly #bases: Bases
  readonly #people: People
  readonly #files: Files
  readonly #clock: Clock
  readonly #readFrom: (base: string, url: string) => Promise<string | Refusal>
  readonly #asks: Limits
  readonly #going = new Set<string>()
  /** The syncs that led to the next run of one, if no person did. */
  readonly #trails = new Map<string, readonly string[]>()
  /** From when a sync may run again. */
  readonly #rests = new Map<string, number>()
  /** The trail of the change that is being saved right now. */
  #trail: readonly string[] = []
  /** The trail of the last sync into each base. What AI makes of it goes on from there, or the two could go round for ever. */
  readonly #brought = new Map<string, readonly string[]>()
  #isClosed = false
  #callOff = (): void => undefined
  constructor(
    parts: { store: Store; bases: Bases; people: People; files: Files; clock: Clock },
    readFrom: (base: string, url: string) => Promise<string | Refusal>,
  ) {
    this.#store = parts.store
    this.#bases = parts.bases
    this.#people = parts.people
    this.#files = parts.files
    this.#clock = parts.clock
    this.#readFrom = readFrom
    this.#asks = new Limits(parts.clock, 60_000)
    this.#bases.watch((base, change) => this.#follow(base, change))
    // Somebody came, left or lost the base, or it was deleted.
    this.#bases.listen((base, { kind }) => {
      if (kind !== 'changed') this.#plan('source_base = ?', [base], [])
    })
    this.#callOff = this.#clock.after(0, () => this.#look())
  }
  close(): void {
    this.#isClosed = true
    this.#callOff()
  }

  #follow(base: string, change: Change): void {
    const { puts, via, undoes } = change,
      byAi = via === 'ai' && isQuiet(change) ? this.#brought.get(base) : undefined
    this.#plan('source_base = ?', [base], via === 'sync' ? this.#trail : (byAi ?? []))
    if (via === 'sync') return
    // Undo, the trash and an earlier version can bring back a table, or records as they were some time ago.
    const back = new Set(
      puts.flatMap(({ at }) => {
        const [top, table = '', part] = at.split('/')
        return top === 'tables' && (part === undefined || part === 'source' || undoes !== undefined) ? [table] : []
      }),
    )
    for (const table of back) this.#plan('base = ? AND in_table = ?', [base, table], [])
  }
  /** Lets these syncs run soon. Those that are to run sooner keep their time. */
  #plan(which: string, values: readonly string[], trail: readonly string[]): void {
    const rows = this.#store.all(`SELECT * FROM syncs WHERE ${which}`, ...values).map((one) => row.parse(one))
    if (rows.length === 0) return
    for (const one of rows) {
      const key = keyOf(one),
        next = Math.max(this.#clock.now() + settles, this.#rests.get(key) ?? 0)
      // What a person did counts, also when a sync did something at the same time.
      const known = this.#trails.get(key)
      if (known === undefined || known.length > trail.length) this.#trails.set(key, trail)
      if (one.next === null || one.next > next) this.#setNext(one, next)
    }
    this.#wait()
  }
  #setNext({ base, in_table }: Row, next: number | null): void {
    this.#store.run('UPDATE syncs SET next = ? WHERE base = ? AND in_table = ?', next, base, in_table)
  }
  #look(): void {
    try {
      const due = this.#store
        .all(
          `SELECT s.* FROM syncs s JOIN bases b ON b.id = s.base
           WHERE s.next <= ? AND b.deleted IS NULL ORDER BY s.next LIMIT 100`,
          this.#clock.now(),
        )
        .map((one) => row.parse(one))
      for (const one of due)
        if (!this.#going.has(keyOf(one)) && this.#going.size < mostAtOnce) void this.#run(one).then(() => this.#wait())
    } catch (error) {
      console.error('Synced tables could not be looked after:', error)
    }
    this.#wait()
  }
  #wait(): void {
    this.#callOff()
    if (this.#isClosed) return
    const next = this.#store
      .all(
        `SELECT s.base, s.in_table, s.next FROM syncs s JOIN bases b ON b.id = s.base
         WHERE s.next IS NOT NULL AND b.deleted IS NULL ORDER BY s.next LIMIT ?`,
        mostAtOnce + 1,
      )
      .find(({ base, in_table }) => !this.#going.has(`${base} ${in_table}`))?.next
    const wait = (typeof next === 'number' ? next : Infinity) - this.#clock.now()
    this.#callOff = this.#clock.after(Math.max(shortestWait, Math.min(wait, lookEvery)), () => this.#look())
  }

  async #actor(person: string): Promise<Actor | undefined> {
    const identity = await this.#people.identity(person)
    return identity === null ? undefined : personOf(identity)
  }
  /** What the source holds, in the name of whoever set this up. */
  #readView(actor: Actor | undefined, target: string, from: Extract<Origin, { kind: 'view' }>): Read | Refusal {
    const may = actor === undefined ? undefined : mayPassOn(this.#bases, actor, from.base, 'viewer')
    if (may === undefined || isRefusal(may))
      return refuse(
        'not_allowed',
        `${actor?.person.name ?? 'Whoever set this up'} ${may !== undefined && may.refused === 'not_allowed' ? 'no longer sees all of' : 'can no longer open'} the base this is filled from`,
      )
    const { base } = may,
      table = base.tables[from.table],
      view = table?.views[from.view]
    if (table === undefined || view === undefined)
      return refuse('not_there', 'The view this is filled from is deleted. It goes on when that is brought back')
    // Only what shows. What a view needs to draw itself is not wanted here.
    const { id, name, order, filter, sorts, hidden, fieldOrder } = view,
      plain = {
        id,
        name,
        order,
        sorts,
        hidden,
        kind: 'grid',
        widths: {},
        ...(filter === undefined ? {} : { filter }),
        ...(fieldOrder === undefined ? {} : { fieldOrder }),
      } as const,
      flat = flatView(base, table, plain)
    if (!this.#files.hasRoom(target, flat as unknown as Json))
      return refuse('too_large', 'The files of this view do not fit into this base any more')
    this.#files.share(from.base, target, flat)
    const incoming = flat.tables[table.id]
    if (incoming === undefined) throw new Error('A flat view has its table')
    return { incoming, name: `${this.#bases.title(from.base)}: ${table.name}, ${view.name}`.slice(0, 1_000) }
  }
  async #readCsv(
    target: string,
    table: string | undefined,
    from: Extract<Origin, { kind: 'csv' }>,
  ): Promise<Read | Refusal> {
    const text = await this.#readFrom(target, from.url),
      { host } = new URL(from.url)
    if (isRefusal(text)) return text
    if (/^\s*<(?:!doctype|html)/i.test(text)) return refuse('invalid', `${host} sent a web page and not CSV`)
    const { base } = this.#bases.whole(target),
      incoming = incomingCsv(text, from.match, table === undefined ? undefined : base.tables[table], base.zone)
    return isRefusal(incoming) ? incoming : { incoming, name: host }
  }

  /** Brings one table up to its source, and notes how that went. Never throws. */
  async #run(one: Row, keeps?: boolean): Promise<Refusal | undefined> {
    const key = keyOf(one),
      trail = this.#trails.get(key) ?? [],
      { base, in_table: table } = one
    this.#going.add(key)
    this.#trails.delete(key)
    const started = performance.now()
    try {
      this.#setNext(one, this.#clock.now() + looksAgain)
      const from = originIn(one)
      const source = this.#bases.wholeOpen(base)?.base.tables[table]?.source
      if (source === undefined) {
        // It was deleted or cut off. If it comes back, that sets the next time again.
        this.#setNext(one, null)
        return refuse('not_there', 'This table is not filled from elsewhere')
      }
      if (from.kind === 'csv') this.#setNext(one, this.#clock.now() + from.minutes * 60_000)
      if (trail.filter((step) => step === key).length >= mostRounds)
        return this.#note(
          one,
          refuse(
            'invalid',
            'This goes round in a circle: what it brings here changes what it is filled from. It stops here until the next change that somebody makes',
          ),
        )
      const read =
        from.kind === 'view'
          ? this.#readView(await this.#actor(one.person), base, from)
          : await this.#readCsv(base, table, from)
      if (this.#isClosed) return undefined
      if (isRefusal(read)) return this.#note(one, read)
      return this.#note(one, this.#save(one, read, [...trail, key], keeps))
    } catch (error) {
      if (this.#isClosed) return undefined
      console.error(`The table ${table} of base ${base} could not be brought up to date:`, error)
      return this.#note(one, refuse('invalid', 'Something went wrong here. It is tried again later'))
    } finally {
      this.#going.delete(key)
      this.#rests.set(
        key,
        // The database keeps whole milliseconds.
        this.#clock.now() + Math.min(60_000, Math.max(shortestGap, Math.ceil((performance.now() - started) * 20))),
      )
    }
  }
  #save(
    { base, in_table: table }: Row,
    { incoming, name }: Read,
    trail: readonly string[],
    keeps?: boolean,
  ): Refusal | undefined {
    const now = new Date(this.#clock.now()).toISOString()
    this.#trail = trail
    this.#brought.set(base, trail)
    try {
      const change = this.#bases.write(
        author,
        base,
        { changeId: newId(''), says: `Update from ${name}`.slice(0, 300) },
        (held) => {
          const { keeps: kept = false, ...source } = held.base.tables[table]?.source ?? { kind: 'view' as const },
            next = { ...source, name, ...((keeps ?? kept) ? { keeps: true } : {}) }
          return broughtIn(held.base, table, incoming, next, { now, by: author.byName })
        },
      )
      return isRefusal(change) && change.refused !== 'no_change' ? change : undefined
    } finally {
      this.#trail = []
    }
  }
  #note({ base, in_table }: Row, problem: Refusal | undefined): Refusal | undefined {
    if (problem === undefined)
      this.#store.run(
        'UPDATE syncs SET updated = ?, problem = NULL WHERE base = ? AND in_table = ?',
        new Date(this.#clock.now()).toISOString(),
        base,
        in_table,
      )
    else
      this.#store.run('UPDATE syncs SET problem = ? WHERE base = ? AND in_table = ?', problem.message, base, in_table)
    return problem
  }

  /** The tables of a base that are filled from elsewhere, and how that goes. */
  list(actor: Actor, base: string) {
    const may = this.#bases.open(actor, base)
    if (isRefusal(may)) return may
    const { tables } = may.base,
      names = new Map(this.#bases.people(base).map(({ id, name }) => [id, name])),
      rows = this.#store.all('SELECT * FROM syncs WHERE base = ?', base).map((one) => row.parse(one))
    return {
      syncs: inOrder(tables).flatMap((table) => {
        if (table.source === undefined) return []
        const one = rows.find(({ in_table }) => in_table === table.id),
          from = one === undefined ? undefined : originIn(one),
          { kind, name, keeps = false } = table.source
        // What went wrong can name what somebody does not see, and so can the column.
        if (may.limited)
          return {
            table: table.id,
            tableName: table.name,
            kind,
            from: name,
            keeps,
            updated: one?.updated ?? null,
            problem:
              one === undefined || one.problem !== null ? 'This could not be updated. An owner can see why' : null,
          }
        // The address of a CSV can have a key in it, so it is not shown again.
        return {
          table: table.id,
          tableName: table.name,
          kind,
          from: name,
          keeps,
          ...(from?.kind === 'csv'
            ? { minutes: from.minutes, ...(from.match === undefined ? {} : { match: from.match }) }
            : {}),
          updated: one?.updated ?? null,
          problem:
            one === undefined
              ? 'Nobody knows any more where this is filled from. Stop it, or make it anew'
              : one.problem,
          ...(one === undefined ? {} : { setUpBy: names.get(one.person) ?? 'Somebody who has left' }),
        }
      }),
    }
  }
  /** The bases somebody could fill a table from, and with one of them its tables and views. */
  choices(actor: Actor, base: string, from: string | undefined) {
    if (from === undefined)
      return { bases: this.#bases.list(actor).flatMap(({ id, title }) => (id === base ? [] : [{ id, title }])) }
    const may = mayPassOn(this.#bases, actor, from, 'viewer')
    if (isRefusal(may)) return may
    const { tables } = may.base
    return {
      tables: inOrder(tables).map(({ id, name, views }) => ({
        id,
        name,
        views: inOrder(views).map(({ id, name }) => ({ id, name })),
      })),
    }
  }
  /** Turns names into IDs, and checks that this person may read there. */
  #viewAsked(
    actor: Actor,
    base: string,
    asked: z.output<typeof fromView>,
  ): Extract<Origin, { kind: 'view' }> | Refusal {
    if (asked.base === base)
      return refuse('invalid', 'Choose another base. In this one, a link or another view does the same')
    const found = viewToPassOn(this.#bases, actor, asked, 'viewer')
    return isRefusal(found) ? found : { kind: 'view', base: asked.base, table: found.table.id, view: found.view.id }
  }

  /** Makes a table that is filled from elsewhere, with what is there now. */
  async add(actor: Actor, base: string, { name, view, csv, keeps }: Asked): Promise<object | Refusal> {
    const may = this.#bases.openAll(actor, base, 'editor', 'you cannot add tables. Ask an owner')
    if (isRefusal(may)) return may
    if ((view === undefined) === (csv === undefined)) return refuse('invalid', 'Give either a view or a CSV address')
    if (!this.#asks.take(base, mostAsks)) return refuse('too_many', 'Too many at once. Wait a minute')
    const count = Number(
      this.#store.one('SELECT count(*) AS count FROM syncs WHERE base = ? AND next IS NOT NULL', base)?.count,
    )
    if (count >= mostInBase)
      return refuse('too_many', `A base has at most ${mostInBase} tables that are filled from elsewhere`)
    const from: Origin | Refusal =
      view !== undefined
        ? this.#viewAsked(actor, base, view)
        : {
            kind: 'csv',
            url: csv?.url ?? '',
            minutes: csv?.minutes ?? 60,
            ...(csv?.match === undefined ? {} : { match: csv.match }),
          }
    if (isRefusal(from)) return from
    const read = from.kind === 'view' ? this.#readView(actor, base, from) : await this.#readCsv(base, undefined, from)
    if (isRefusal(read)) return read
    // Reading takes a while, and a lot can happen meanwhile.
    const still = this.#bases.openAll(actor, base, 'editor', 'you cannot add tables. Ask an owner')
    if (isRefusal(still)) return still
    const id = `t_${newId('')}`,
      now = this.#clock.now(),
      at = new Date(now).toISOString(),
      by: Author = { by: actor.person.id, byName: actor.shownAs, via: actor.via, session: 'sync' },
      source: Source = { kind: from.kind, name: read.name, ...(keeps === true ? { keeps } : {}) }
    const change = this.#store.together(() => {
      const made = this.#bases.write(
        by,
        base,
        { changeId: newId(''), says: `Add ${name}, filled from ${read.name}`.slice(0, 300) },
        (held): Done | Refusal =>
          tableFrom(held.base, { id, view: `v_${newId('')}`, name }, read.incoming, source, {
            now: at,
            by: author.byName,
          }),
      )
      if (!isRefusal(made))
        this.#store.run(
          'INSERT INTO syncs VALUES (?, ?, ?, ?, ?, ?, ?, NULL)',
          base,
          id,
          actor.person.id,
          JSON.stringify(from),
          from.kind === 'view' ? from.base : null,
          now + (from.kind === 'csv' ? from.minutes * 60_000 : looksAgain),
          at,
        )
      return made
    })
    this.#wait()
    return isRefusal(change)
      ? change
      : { table: id, records: Object.keys(read.incoming.records).length, revision: change.revision }
  }
  #known(actor: Actor, base: string, key: string): Row | Refusal {
    const may = this.#bases.openAll(actor, base, 'editor', 'you cannot change what fills its tables. Ask an owner')
    if (isRefusal(may)) return may
    const table = find('table', may.base.tables, key)
    if (isRefusal(table)) return table
    const one = this.#store.one('SELECT * FROM syncs WHERE base = ? AND in_table = ?', base, table.id)
    return one === undefined || table.source === undefined
      ? refuse('not_there', `${table.name} is not filled from elsewhere`)
      : row.parse(one)
  }
  /** Changes where from or how, and updates at once. Whoever changes where from is then the one it is read for. */
  async change(actor: Actor, base: string, table: string, { view, csv, keeps }: Changed): Promise<object | Refusal> {
    const one = this.#known(actor, base, table)
    if (isRefusal(one)) return one
    const old = originIn(one)
    if ((view !== undefined && old.kind !== 'view') || (csv !== undefined && old.kind !== 'csv'))
      return refuse('invalid', 'A view cannot become a CSV address, or the other way round. Add a new table')
    const viewNow = view === undefined ? undefined : this.#viewAsked(actor, base, view)
    if (isRefusal(viewNow)) return viewNow
    const from: Origin =
        viewNow ??
        (old.kind === 'csv'
          ? { ...old, ...Object.fromEntries(Object.entries(csv ?? {}).filter(([, part]) => part !== undefined)) }
          : old),
      person = view !== undefined || csv?.url !== undefined ? actor.person.id : one.person
    this.#store.run(
      'UPDATE syncs SET source = ?, source_base = ?, person = ? WHERE base = ? AND in_table = ?',
      JSON.stringify(from),
      from.kind === 'view' ? from.base : null,
      person,
      base,
      one.in_table,
    )
    return this.updateNow(actor, base, one.in_table, keeps)
  }
  async updateNow(actor: Actor, base: string, table: string, keeps?: boolean): Promise<object | Refusal> {
    const one = this.#known(actor, base, table)
    if (isRefusal(one)) return one
    if (!this.#asks.take(base, mostAsks)) return refuse('too_many', 'Too many updates at once. Wait a minute')
    if (this.#going.has(keyOf(one))) return refuse('too_many', 'It is being updated right now')
    this.#trails.delete(keyOf(one))
    const problem = await this.#run(one, keeps)
    this.#wait()
    return problem ?? { updated: new Date(this.#clock.now()).toISOString() }
  }
}
