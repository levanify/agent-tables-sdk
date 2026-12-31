import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import {
  type Base,
  filesNamed,
  flatView,
  type HeldFile,
  isRefusal,
  type Json,
  type Refusal,
  refuse,
} from '@agent-tables/engine'
import { isoDateTime, stored, text } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import type { Bases } from './bases.ts'
import type { Clock } from './clock.ts'
import type { Crowd } from './crowd.ts'
import { csvOf } from './csv.ts'
import type { Files } from './files.ts'
import { Limits } from './limits.ts'
import type { MapTiles } from './maps.ts'
import { mayPassOn, stillShows, viewToPassOn } from './passing-on.ts'
import { hashPassword, passwordMatches } from './passwords.ts'
import type { Actor } from './people.ts'
import { newId, printOf } from './rules/tokens.ts'
import type { Database } from './store.ts'

const mostLinks = 100,
  /** How long a password counts before it is asked for again. */
  passLasts = 12 * 60 * 60_000,
  mostKept = 50
/** In a quarter of an hour. The one for the link is for guesses that come from many places. */
const tries = { visitor: 10, link: 200 }
/** What can be set about a link. */
export const linkSettings = {
  password: Schema.optional(Schema.NullOr(text(200, 6))).annotate({
    description: 'Visitors need it. Null takes it away',
  }),
  ends: Schema.optional(Schema.NullOr(isoDateTime)).annotate({
    description: 'When it stops working, such as 2027-01-31T17:00:00Z',
  }),
  csv: Schema.optional(Schema.Boolean).annotate({
    description: 'Whether visitors may download what they see as CSV. They may not if left out. A chart has none',
  }),
}
type Settings = Schema.Struct.Type<typeof linkSettings>
const row = Schema.Struct({
  id: Schema.String,
  base: Schema.String,
  in_table: Schema.String,
  view: Schema.String,
  print: Schema.String,
  turn: Schema.Finite,
  person: Schema.String,
  created: Schema.String,
  ends: Schema.NullOr(Schema.Finite),
  password: Schema.NullOr(Schema.String),
  csv: Schema.Boolean,
})
type Row = typeof row.Type
const rowIn = stored(row)
/** The one view as visitors get it, ready to send. */
interface Shown {
  readonly from: Base
  /** Dates such as "today" move on, so it is worked out again each minute. */
  readonly minute: number
  readonly base: Base
  readonly text: string
  readonly print: string
  readonly files: ReadonlyMap<string, HeldFile>
}
/** The same words for a wrong, a removed and an ended link, so nobody learns which it was. */
const notThere = () =>
  refuse('not_there', 'This link does not work, or no longer. Ask whoever gave it to you for a new one')

const noCsv = () => refuse('invalid', 'A chart cannot be downloaded as CSV. Share a grid of the same records for that')

/**
 * Links that show one view to whoever has them, without an account.
 *
 * Only a print of the secret in a link is in the database. The secret itself is made from the ID of the link with
 * a key that is kept outside the database, so an editor can copy the link again and a copy of the database lets
 * nobody in. Should that key be lost, links go on working, and only copying one again needs a new address.
 */
export class ViewLinks {
  readonly #db: Database
  readonly #bases: Bases
  readonly #crowd: Crowd
  readonly #files: Files
  readonly #clock: Clock
  readonly #key: string
  readonly #origin: string
  readonly #maps: MapTiles | undefined
  readonly #tries: { readonly visitor: Limits; readonly link: Limits }
  readonly #shown = new Map<string, Shown>()
  constructor(
    { db, bases, crowd, files, clock }: { db: Database; bases: Bases; crowd: Crowd; files: Files; clock: Clock },
    { key, origin, maps }: { key: string; origin: string; maps?: MapTiles | undefined },
  ) {
    this.#db = db
    this.#bases = bases
    this.#crowd = crowd
    this.#files = files
    this.#clock = clock
    this.#key = key
    this.#origin = origin
    this.#maps = maps
    // Kept apart, so that many visitors cannot push out what is counted for a link.
    const quarter = 15 * 60_000
    this.#tries = { visitor: new Limits(clock, quarter), link: new Limits(clock, quarter) }
  }

  async list(actor: Actor, base: string) {
    const may = await mayPassOn(this.#bases, actor, base, 'editor')
    if (isRefusal(may)) return may
    const { tables } = may.base,
      names = new Map((await this.#bases.people(base)).map(({ id, name }) => [id, name])),
      isPublic = await this.#bases.mayBePublic(base),
      rows = await this.#db.all('SELECT * FROM view_links WHERE base = $1 ORDER BY created, id', [base]),
      all = rows.map((one) => rowIn(one)),
      shows = await stillShows(
        this.#bases,
        base,
        all.map(({ person }) => person),
      )
    const links = all.map((link) => {
      const table = tables[link.in_table],
        view = table?.views[link.view],
        token = this.#tokenOf(link.id, link.turn),
        isKnown = printOf(token) === link.print,
        problem =
          view === undefined
            ? 'The view is deleted. The link works again when the view is brought back'
            : link.ends !== null && link.ends <= this.#clock.now()
              ? 'This link has ended'
              : !isPublic
                ? 'This link has stopped, because your organization does not allow opening things to the internet'
                : !shows(link.person)
                  ? `This link has stopped, because ${names.get(link.person) ?? 'whoever made it'} does not see all of this base. Change anything about it, and it works again in your name`
                  : isKnown
                    ? undefined
                    : 'This link works, but it cannot be shown again. Give it a new address to copy it'
      return {
        id: link.id,
        table: link.in_table,
        view: link.view,
        name: view === undefined ? 'A deleted view' : `${table?.name}: ${view.name}`,
        ...(isKnown ? { address: this.#address(token), embed: this.#address(token, '/embed/') } : {}),
        hasPassword: link.password !== null,
        ...(link.ends === null ? {} : { ends: new Date(link.ends).toISOString() }),
        csv: link.csv,
        madeBy: names.get(link.person) ?? 'Somebody who has left',
        created: link.created,
        ...(problem === undefined ? {} : { problem }),
      }
    })
    return { links }
  }
  async #one(actor: Actor, base: string, id: string) {
    const all = await this.list(actor, base)
    return isRefusal(all)
      ? all
      : (all.links.find((link) => link.id === id) ?? refuse('not_there', 'There is no such link'))
  }
  async add(actor: Actor, base: string, asked: Settings & { readonly table: string; readonly view: string }) {
    const password = asked.password == null ? null : await hashPassword(asked.password),
      id = newId('l_')
    const no = await this.#bases.alone(base, async ({ sql }) => {
      const found = await viewToPassOn(this.#bases, actor, { base, ...asked }, 'editor', sql)
      if (isRefusal(found)) return found
      const no = await this.#bases.mayPublish(actor, base, sql)
      if (no !== undefined) return no
      const { table, view } = found
      if (asked.csv === true && view.kind === 'chart') return noCsv()
      const count = Number((await sql.one('SELECT count(*) AS count FROM view_links WHERE base = $1', [base]))?.count)
      if (count >= mostLinks) return refuse('too_many', `A base has at most ${mostLinks} links. Remove one first`)
      const ends = this.#endsAt(asked.ends)
      if (isRefusal(ends)) return ends
      await sql.run('INSERT INTO view_links VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8, $9, $10)', [
        ...[id, base, table.id, view.id, printOf(this.#tokenOf(id, 0)), actor.person.id],
        ...[new Date(this.#clock.now()).toISOString(), ends, password, asked.csv === true],
      ])
      return undefined
    })
    return no ?? this.#one(actor, base, id)
  }
  /** Changes what is given. A new address makes the old one stop at once. */
  async change(
    actor: Actor,
    base: string,
    id: string,
    asked: Settings & { readonly newAddress?: boolean | undefined },
  ) {
    const password = asked.password == null ? null : await hashPassword(asked.password)
    const no = await this.#bases.alone(base, async ({ sql }) => {
      const may = await mayPassOn(this.#bases, actor, base, 'editor', sql)
      if (isRefusal(may)) return may
      const no = await this.#bases.mayPublish(actor, base, sql)
      if (no !== undefined) return no
      const found = await sql.one('SELECT * FROM view_links WHERE base = $1 AND id = $2', [base, id])
      if (found === undefined) return refuse('not_there', 'There is no such link')
      const old = rowIn(found)
      if (asked.csv === true && may.base.tables[old.in_table]?.views[old.view]?.kind === 'chart') return noCsv()
      const ends = asked.ends === undefined ? old.ends : this.#endsAt(asked.ends),
        turn = asked.newAddress === true ? old.turn + 1 : old.turn
      if (isRefusal(ends)) return ends
      // Whoever changes a link that has stopped answers for it from then on.
      const shows = await stillShows(this.#bases, base, [old.person], sql)
      await sql.run(
        'UPDATE view_links SET print = $1, turn = $2, ends = $3, password = $4, csv = $5, person = $6 WHERE id = $7',
        [
          ...[asked.newAddress === true ? printOf(this.#tokenOf(id, turn)) : old.print, turn, ends],
          ...[asked.password === undefined ? old.password : password, asked.csv ?? old.csv],
          ...[shows(old.person) ? old.person : actor.person.id, id],
        ],
      )
      return undefined
    })
    return no ?? this.#one(actor, base, id)
  }
  async remove(actor: Actor, base: string, id: string): Promise<Refusal | undefined> {
    const may = await mayPassOn(this.#bases, actor, base, 'editor')
    if (isRefusal(may)) return may
    return (await this.#db.run('DELETE FROM view_links WHERE base = $1 AND id = $2', [base, id])) === 0
      ? refuse('not_there', 'There is no such link')
      : undefined
  }
  #endsAt(ends: string | null | undefined): number | null | Refusal {
    if (ends == null) return null
    const at = Date.parse(ends)
    return at > this.#clock.now() ? at : refuse('invalid', 'The end has to be in the future')
  }
  #signed(text: string): string {
    return createHmac('sha256', this.#key).update(text).digest('base64url')
  }
  readonly #tokenOf = (id: string, turn: number): string => this.#signed(`link ${id} ${turn}`)
  /** The secret stands after the #, which browsers keep to themselves. So no log and no other site gets it. */
  #address(token: string, path = '/'): string {
    return `${this.#origin}${path}#view/${token}`
  }

  /** What follows is for visitors. They have the token and nothing else. */
  async #find(token: string): Promise<{ readonly link: Row; readonly shown: Shown } | Refusal> {
    const found = await this.#db.one('SELECT * FROM view_links WHERE print = $1', [printOf(token)]),
      link = found === undefined ? undefined : rowIn(found)
    if (link === undefined || (link.ends !== null && link.ends <= this.#clock.now())) return notThere()
    await this.#crowd.load(link.base)
    if (!(await stillShows(this.#bases, link.base, [link.person]))(link.person)) return notThere()
    const shown = await this.#shownBy(link)
    return shown === undefined ? notThere() : { link, shown }
  }
  async #shownBy(link: Row): Promise<Shown | undefined> {
    const from = (await this.#bases.wholeOpen(link.base))?.base,
      table = from?.tables[link.in_table],
      view = table?.views[link.view]
    if (from === undefined || table === undefined || view === undefined) return undefined
    const key = `${link.base} ${table.id} ${view.id}`,
      minute = Math.floor(this.#clock.now() / 60_000),
      known = this.#shown.get(key)
    if (known?.from === from && known.minute === minute) return known
    const base = flatView(from, table, view),
      text = JSON.stringify(base),
      shown: Shown = {
        from,
        minute,
        base,
        text,
        print: createHash('sha256').update(text).digest('base64url'),
        files: new Map(filesNamed(base as unknown as Json).map((file) => [file.id, file])),
      }
    this.#shown.delete(key)
    this.#shown.set(key, shown)
    for (const [oldest] of this.#shown) {
      if (this.#shown.size <= mostKept) break
      this.#shown.delete(oldest)
    }
    return shown
  }
  /** Says that a password was right, until then. A new password or address ends it. */
  #passFor(link: Row, until: number): string {
    return `${until}.${this.#signed(`pass ${link.print} ${link.password} ${until}`)}`
  }
  #isOpen(link: Row, pass: string): boolean {
    if (link.password === null) return true
    const until = Number(pass.split('.', 1)[0])
    if (!(until > this.#clock.now())) return false
    const [mine, theirs] = [this.#passFor(link, until), pass].map((one) => createHash('sha256').update(one).digest())
    return mine !== undefined && theirs !== undefined && timingSafeEqual(mine, theirs)
  }
  /** The view as text to send, with a print of it that stays the same until something changes. */
  async read(token: string, pass: string) {
    const found = await this.#find(token)
    if (isRefusal(found)) return found
    const { link, shown } = found
    if (!this.#isOpen(link, pass)) return { print: 'locked', text: '{"locked":true}' }
    const maps = this.#maps === undefined ? '' : `"maps":${JSON.stringify(this.#maps)},`,
      about = `"csv":${link.csv},${maps}`
    return { print: printOf(`${about} ${shown.print}`), text: `{${about}"base":${shown.text}}` }
  }
  /** Takes the password and gives a pass for a while. */
  async open(token: string, password: string, visitor: string): Promise<{ readonly pass: string } | Refusal> {
    const found = await this.#find(token)
    if (isRefusal(found)) return found
    const { link } = found
    if (link.password === null) return { pass: '' }
    const own = `${link.id} ${visitor}`
    // Counted before the password is checked, so that tries sent at the same time all count.
    if (!this.#tries.visitor.take(own, tries.visitor) || !this.#tries.link.take(link.id, tries.link))
      return refuse('too_many', 'Too many tries. Wait 15 minutes and try again')
    if (!(await passwordMatches(password, link.password))) return refuse('not_allowed', 'The password is wrong')
    // One that was right does not count. The others still do, so it does not help somebody who guesses.
    this.#tries.visitor.giveBack(own)
    this.#tries.link.giveBack(link.id)
    return { pass: this.#passFor(link, this.#clock.now() + passLasts) }
  }
  async #opened(token: string, pass: string) {
    const found = await this.#find(token)
    return isRefusal(found) || this.#isOpen(found.link, pass)
      ? found
      : refuse('not_allowed', 'This view needs its password first')
  }
  async csv(token: string, pass: string): Promise<string | Refusal> {
    const found = await this.#opened(token, pass)
    if (isRefusal(found)) return found
    if (!found.link.csv) return refuse('not_allowed', 'This view cannot be downloaded')
    return csvOf(found.shown.base, found.link.in_table, found.link.view)
  }
  /** Only a file that the view shows, and not any file of the base. */
  async file(token: string, pass: string, id: string) {
    const found = await this.#opened(token, pass)
    if (isRefusal(found)) return found
    const file = found.shown.files.get(id),
      kept = file === undefined ? undefined : await this.#files.find(found.link.base, id)
    if (file === undefined || kept === undefined) return refuse('not_there', 'There is no such file in this view')
    return { ...kept, file, content: () => this.#files.content(kept) }
  }
}
