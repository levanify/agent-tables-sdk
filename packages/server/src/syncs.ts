import type { People } from '@agent-access/client'
import type { Sql } from '@agent-kit/database'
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
import { byTag, stored } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import { isQuiet } from './ai.ts'
import { Alarm } from './alarm.ts'
import type { Author, Bases } from './bases.ts'
import type { Clock } from './clock.ts'
import type { Files } from './files.ts'
import type { Going } from './going.ts'
import { Limits } from './limits.ts'
import { mayPassOn, viewToPassOn } from './passing-on.ts'
import { type Actor, personOf } from './people.ts'
import { newId } from './rules/tokens.ts'
import type { Database } from './store.ts'
import { type fromView, minutes, type syncAsked, type syncChanged } from './sync-input.ts'

/** Changes that come within this time are one update. */
const settles = 2_000,
  /** A busy base is copied at most this often, and less often if that takes long. */
  shortestGap = 5_000,
  /** A view can change without an edit, as with a filter for "today". */
  looksAgain = 60 * 60_000,
  /** So that something that keeps failing cannot take all the time there is. */
  shortestWait = 100,
  mostAtOnce = 4,
  mostInBase = 50,
  /** In a minute, for each base. */
  mostAsks = 30,
  /** How often one sync may set itself off again through others. */
  mostRounds = 3
const origin = byTag('kind', [
  Schema.Struct({ kind: Schema.Literal('view'), base: Schema.String, table: Schema.String, view: Schema.String }),
  Schema.Struct({ kind: Schema.Literal('csv'), url: Schema.String, match: Schema.optional(Schema.String), minutes }),
])
type Origin = typeof origin.Type
type Asked = Schema.Struct.Type<typeof syncAsked>
type Changed = Schema.Struct.Type<typeof syncChanged>

const row = Schema.Struct({
  base: Schema.String,
  in_table: Schema.String,
  person: Schema.String,
  source: Schema.String,
  next: Schema.NullOr(Schema.Finite),
  updated: Schema.NullOr(Schema.String),
  problem: Schema.NullOr(Schema.String),
})
type Row = typeof row.Type
const rowIn = stored(row),
  originOf = stored(origin)
const originIn = ({ source }: Row): Origin => originOf(JSON.parse(source))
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
  readonly #db: Database
  readonly #bases: Bases
  readonly #people: People
  readonly #files: Files
  readonly #clock: Clock
  readonly #readFrom: (base: string, url: string) => Promise<string | Refusal>
  readonly #asks: Limits
  readonly #going: Going
  readonly #alarm: Alarm
  readonly #running = new Set<string>()
  /** The syncs that led to the next run of one, if no person did. */
  readonly #trails = new Map<string, readonly string[]>()
  /** From when a sync may run again. */
  readonly #rests = new Map<string, number>()
  /** The trails of the changes that are being saved right now, by their changeId. */
  readonly #saving = new Map<string, readonly string[]>()
  /** The trail of the last sync into each base. What AI makes of it goes on from there, or the two could go round for ever. */
  readonly #brought = new Map<string, readonly string[]>()
  #isClosed = false
  constructor(
    parts: { db: Database; bases: Bases; people: People; files: Files; clock: Clock; going: Going },
    readFrom: (base: string, url: string) => Promise<string | Refusal>,
  ) {
    this.#db = parts.db
    this.#bases = parts.bases
    this.#people = parts.people
    this.#files = parts.files
    this.#clock = parts.clock
    this.#going = parts.going
    this.#readFrom = readFrom
    this.#asks = new Limits(parts.clock, 60_000)
    this.#alarm = new Alarm(
      parts,
      () => this.#look(),
      () => this.#next(),
      { shortestWait },
    )
    this.#bases.watch((sql, base, change) => this.#follow(sql, base, change))
    // Somebody came, left or lost the base, or it was deleted.
    this.#bases.listen(async (base, { kind }) => {
      if (kind !== 'changed') await this.#plan(await this.#from(this.#db, base), [])
    })
    this.#alarm.soon()
  }
  close(): void {
    this.#isClosed = true
    this.#alarm.close()
  }

  /** The syncs that read from this base. */
  async #from(sql: Sql, base: string): Promise<readonly Row[]> {
    return (await sql.all('SELECT * FROM syncs WHERE source_base = $1', [base])).map((one) => rowIn(one))
  }
  async #follow(sql: Sql, base: string, change: Change) {
    const { puts, via, undoes, changeId } = change,
      byAi = via === 'ai' && isQuiet(change) ? this.#brought.get(base) : undefined,
      trail = via === 'sync' ? this.#saving.get(changeId) : byAi,
      from = await this.#from(sql, base)
    // Undo, the trash and an earlier version can bring back a table, or records as they were some time ago.
    const tables = puts.flatMap(({ at }) => {
      const [top, table = '', part] = at.split('/')
      return top === 'tables' && (part === undefined || part === 'source' || undoes !== undefined) ? [table] : []
    })
    const back =
      via === 'sync' || tables.length === 0
        ? []
        : await sql.all('SELECT * FROM syncs WHERE base = $1 AND in_table = ANY($2)', [base, [...new Set(tables)]])
    if (from.length + back.length === 0) return undefined
    return async () => {
      await this.#plan(from, trail ?? [])
      await this.#plan(
        back.map((one) => rowIn(one)),
        [],
      )
    }
  }
  /** Lets these syncs run soon. Those that are to run sooner keep their time. */
  async #plan(rows: readonly Row[], trail: readonly string[]): Promise<void> {
    if (rows.length === 0) return
    for (const one of rows) {
      const key = keyOf(one),
        next = Math.max(this.#clock.now() + settles, this.#rests.get(key) ?? 0)
      // What a person did counts, also when a sync did something at the same time.
      const known = this.#trails.get(key)
      if (known === undefined || known.length > trail.length) this.#trails.set(key, trail)
      await this.#db.run(
        'UPDATE syncs SET next = $1 WHERE base = $2 AND in_table = $3 AND (next IS NULL OR next > $1)',
        [next, one.base, one.in_table],
      )
    }
    await this.#alarm.wait()
  }
  async #look(): Promise<void> {
    try {
      // One that ends while we read is still among what we read.
      const before = new Set(this.#running)
      const due = await this.#db.all(
        `SELECT s.* FROM syncs s JOIN bases b ON b.id = s.base
         WHERE s.next <= $1 AND b.deleted IS NULL ORDER BY s.next, s.base, s.in_table LIMIT 100`,
        [this.#clock.now()],
      )
      for (const one of due.map((one) => rowIn(one)))
        if (!before.has(keyOf(one)) && !this.#running.has(keyOf(one)) && this.#running.size < mostAtOnce)
          this.#going.start(
            'A synced table',
            this.#run(one).then(() => this.#alarm.wait()),
          )
    } catch (error) {
      console.error('Synced tables could not be looked after:', error)
    }
  }
  async #next(): Promise<number | undefined> {
    const rows = await this.#db.all(
      `SELECT s.base, s.in_table, s.next FROM syncs s JOIN bases b ON b.id = s.base
       WHERE s.next IS NOT NULL AND b.deleted IS NULL ORDER BY s.next LIMIT $1`,
      [mostAtOnce + 1],
    )
    const next = rows.find(({ base, in_table }) => !this.#running.has(`${base} ${in_table}`))?.next
    return typeof next === 'number' ? next : undefined
  }

  async #actor(person: string): Promise<Actor | undefined> {
    const identity = await this.#people.identity(person)
    return identity === null ? undefined : personOf(identity)
  }
  /** What the source holds, in the name of whoever set this up. */
  async #readView(
    actor: Actor | undefined,
    target: string,
    from: Extract<Origin, { kind: 'view' }>,
  ): Promise<Read | Refusal> {
    const may = actor === undefined ? undefined : await mayPassOn(this.#bases, actor, from.base, 'viewer')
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
    const tree = flat as unknown as Json
    const fits = await this.#bases.alone(target, async ({ sql }) => {
      if (!(await this.#files.hasRoom(sql, target, tree))) return false
      await this.#files.share(sql, from.base, target, tree)
      return true
    })
    if (!fits) return refuse('too_large', 'The files of this view do not fit into this base any more')
    const incoming = flat.tables[table.id]
    if (incoming === undefined) throw new Error('A flat view has its table')
    return { incoming, name: `${await this.#bases.title(from.base)}: ${table.name}, ${view.name}`.slice(0, 1_000) }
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
    const { base } = await this.#bases.whole(target),
      incoming = incomingCsv(text, from.match, table === undefined ? undefined : base.tables[table], base.zone)
    return isRefusal(incoming) ? incoming : { incoming, name: host }
  }

  /** Brings one table up to its source, and notes how that went. Never throws. */
  async #run(one: Row, keeps?: boolean): Promise<Refusal | undefined> {
    const key = keyOf(one),
      trail = this.#trails.get(key) ?? [],
      { base, in_table: table } = one
    this.#running.add(key)
    this.#trails.delete(key)
    const started = performance.now()
    try {
      const from = originIn(one),
        now = this.#clock.now(),
        next = now + (from.kind === 'csv' ? from.minutes * 60_000 : looksAgain)
      // Before anything is read, so that what changes from now on leads to one more run.
      await this.#db.run('UPDATE syncs SET next = $1 WHERE base = $2 AND in_table = $3', [next, base, table])
      if ((await this.#bases.wholeOpen(base))?.base.tables[table]?.source === undefined) {
        // It was deleted or cut off. If it comes back, that sets the next time again.
        await this.#db.run('UPDATE syncs SET next = NULL WHERE base = $1 AND in_table = $2 AND next = $3', [
          ...[base, table, next],
        ])
        return refuse('not_there', 'This table is not filled from elsewhere')
      }
      if (trail.filter((step) => step === key).length >= mostRounds)
        return await this.#note(
          one,
          refuse(
            'invalid',
            'This goes round in a circle: what it brings here changes what it is filled from. It stops here until the next change that somebody makes',
          ),
        )
      const read =
        from.kind === 'view'
          ? await this.#readView(await this.#actor(one.person), base, from)
          : await this.#readCsv(base, table, from)
      if (this.#isClosed) return undefined
      if (isRefusal(read)) return await this.#note(one, read)
      return await this.#note(one, await this.#save(one, read, [...trail, key], keeps))
    } catch (error) {
      if (this.#isClosed) return undefined
      console.error(`The table ${table} of base ${base} could not be brought up to date:`, error)
      return await this.#note(one, refuse('invalid', 'Something went wrong here. It is tried again later'))
    } finally {
      this.#running.delete(key)
      this.#rests.set(
        key,
        // The database keeps whole milliseconds.
        this.#clock.now() + Math.min(60_000, Math.max(shortestGap, Math.ceil((performance.now() - started) * 20))),
      )
    }
  }
  async #save(
    { base, in_table: table }: Row,
    { incoming, name }: Read,
    trail: readonly string[],
    keeps?: boolean,
  ): Promise<Refusal | undefined> {
    const changeId = newId(''),
      now = new Date(this.#clock.now()).toISOString()
    this.#saving.set(changeId, trail)
    this.#brought.set(base, trail)
    try {
      const change = await this.#bases.write(
        author,
        base,
        { changeId, says: `Update from ${name}`.slice(0, 300) },
        (held) => {
          const { keeps: kept = false, ...source } = held.base.tables[table]?.source ?? { kind: 'view' as const },
            next = { ...source, name, ...((keeps ?? kept) ? { keeps: true } : {}) }
          return broughtIn(held.base, table, incoming, next, { now, by: author.byName })
        },
      )
      return isRefusal(change) && change.refused !== 'no_change' ? change : undefined
    } finally {
      this.#saving.delete(changeId)
    }
  }
  async #note({ base, in_table }: Row, problem: Refusal | undefined): Promise<Refusal | undefined> {
    if (problem === undefined)
      await this.#db.run('UPDATE syncs SET updated = $1, problem = NULL WHERE base = $2 AND in_table = $3', [
        ...[new Date(this.#clock.now()).toISOString(), base, in_table],
      ])
    else
      await this.#db.run('UPDATE syncs SET problem = $1 WHERE base = $2 AND in_table = $3', [
        ...[problem.message, base, in_table],
      ])
    return problem
  }

  /** The tables of a base that are filled from elsewhere, and how that goes. */
  async list(actor: Actor, base: string) {
    const may = await this.#bases.open(actor, base)
    if (isRefusal(may)) return may
    const { tables } = may.base,
      names = new Map((await this.#bases.people(base)).map(({ id, name }) => [id, name])),
      rows = (await this.#db.all('SELECT * FROM syncs WHERE base = $1', [base])).map((one) => rowIn(one))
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
  async choices(actor: Actor, base: string, from: string | undefined) {
    if (from === undefined)
      return { bases: (await this.#bases.list(actor)).flatMap(({ id, title }) => (id === base ? [] : [{ id, title }])) }
    const may = await mayPassOn(this.#bases, actor, from, 'viewer')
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
  async #viewAsked(
    actor: Actor,
    base: string,
    asked: typeof fromView.Type,
  ): Promise<Extract<Origin, { kind: 'view' }> | Refusal> {
    if (asked.base === base)
      return refuse('invalid', 'Choose another base. In this one, a link or another view does the same')
    const found = await viewToPassOn(this.#bases, actor, asked, 'viewer')
    return isRefusal(found) ? found : { kind: 'view', base: asked.base, table: found.table.id, view: found.view.id }
  }

  /** Makes a table that is filled from elsewhere, with what is there now. */
  async add(actor: Actor, base: string, { name, view, csv, keeps }: Asked): Promise<object | Refusal> {
    const refuses = async (sql: Sql): Promise<Refusal | undefined> => {
      const may = await this.#bases.openAll(actor, base, 'editor', 'you cannot add tables. Ask an owner', sql)
      if (isRefusal(may)) return may
      const row = await sql.one('SELECT count(*) AS count FROM syncs WHERE base = $1 AND next IS NOT NULL', [base])
      return Number(row?.count) >= mostInBase
        ? refuse('too_many', `A base has at most ${mostInBase} tables that are filled from elsewhere`)
        : undefined
    }
    const no = await refuses(this.#db)
    if (no !== undefined) return no
    if ((view === undefined) === (csv === undefined)) return refuse('invalid', 'Give either a view or a CSV address')
    if (!this.#asks.take(base, mostAsks)) return refuse('too_many', 'Too many at once. Wait a minute')
    const from: Origin | Refusal =
      view !== undefined
        ? await this.#viewAsked(actor, base, view)
        : {
            kind: 'csv',
            url: csv?.url ?? '',
            minutes: csv?.minutes ?? 60,
            ...(csv?.match === undefined ? {} : { match: csv.match }),
          }
    if (isRefusal(from)) return from
    const read =
      from.kind === 'view' ? await this.#readView(actor, base, from) : await this.#readCsv(base, undefined, from)
    if (isRefusal(read)) return read
    const id = `t_${newId('')}`,
      now = this.#clock.now(),
      at = new Date(now).toISOString(),
      by: Author = { by: actor.person.id, byName: actor.shownAs, via: actor.via, session: 'sync' },
      source: Source = { kind: from.kind, name: read.name, ...(keeps === true ? { keeps } : {}) }
    const change = await this.#bases.alone(base, async ({ sql, write }) => {
      // Reading takes a while, and a lot can happen meanwhile.
      const no = await refuses(sql)
      if (no !== undefined) return no
      const made = await write(
        by,
        { changeId: newId(''), says: `Add ${name}, filled from ${read.name}`.slice(0, 300) },
        (held): Done | Refusal =>
          tableFrom(held.base, { id, view: `v_${newId('')}`, name }, read.incoming, source, {
            now: at,
            by: author.byName,
          }),
      )
      if (!isRefusal(made))
        await sql.run('INSERT INTO syncs VALUES ($1, $2, $3, $4, $5, $6, $7, NULL)', [
          ...[base, id, actor.person.id, JSON.stringify(from), from.kind === 'view' ? from.base : null],
          ...[now + (from.kind === 'csv' ? from.minutes * 60_000 : looksAgain), at],
        ])
      return made
    })
    await this.#alarm.wait()
    return isRefusal(change)
      ? change
      : { table: id, records: Object.keys(read.incoming.records).length, revision: change.revision }
  }
  async #known(actor: Actor, base: string, key: string, sql: Sql = this.#db): Promise<Row | Refusal> {
    const may = await this.#bases.openAll(
      ...([actor, base, 'editor', 'you cannot change what fills its tables. Ask an owner', sql] as const),
    )
    if (isRefusal(may)) return may
    const table = find('table', may.base.tables, key)
    if (isRefusal(table)) return table
    const one = await sql.one('SELECT * FROM syncs WHERE base = $1 AND in_table = $2', [base, table.id])
    return one === undefined || table.source === undefined
      ? refuse('not_there', `${table.name} is not filled from elsewhere`)
      : rowIn(one)
  }
  /** Changes where from or how, and updates at once. Whoever changes where from is then the one it is read for. */
  async change(actor: Actor, base: string, table: string, { view, csv, keeps }: Changed): Promise<object | Refusal> {
    const viewNow = view === undefined ? undefined : await this.#viewAsked(actor, base, view)
    const one = await this.#bases.alone(base, async ({ sql }) => {
      const one = await this.#known(actor, base, table, sql)
      if (isRefusal(one)) return one
      const old = originIn(one)
      if ((view !== undefined && old.kind !== 'view') || (csv !== undefined && old.kind !== 'csv'))
        return refuse('invalid', 'A view cannot become a CSV address, or the other way round. Add a new table')
      if (isRefusal(viewNow)) return viewNow
      const from: Origin =
          viewNow ??
          (old.kind === 'csv'
            ? { ...old, ...Object.fromEntries(Object.entries(csv ?? {}).filter(([, part]) => part !== undefined)) }
            : old),
        person = view !== undefined || csv?.url !== undefined ? actor.person.id : one.person
      await sql.run('UPDATE syncs SET source = $1, source_base = $2, person = $3 WHERE base = $4 AND in_table = $5', [
        ...[JSON.stringify(from), from.kind === 'view' ? from.base : null, person, base, one.in_table],
      ])
      return one
    })
    return isRefusal(one) ? one : this.updateNow(actor, base, one.in_table, keeps)
  }
  async updateNow(actor: Actor, base: string, table: string, keeps?: boolean): Promise<object | Refusal> {
    const one = await this.#known(actor, base, table)
    if (isRefusal(one)) return one
    if (!this.#asks.take(base, mostAsks)) return refuse('too_many', 'Too many updates at once. Wait a minute')
    if (this.#running.has(keyOf(one))) return refuse('too_many', 'It is being updated right now')
    this.#trails.delete(keyOf(one))
    const problem = await this.#run(one, keeps)
    await this.#alarm.wait()
    return problem ?? { updated: new Date(this.#clock.now()).toISOString() }
  }
}
