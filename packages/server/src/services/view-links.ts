import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { Database } from '@agent-kit/database/effect'
import { type Base, filesNamed, flatView, type HeldFile, type Json } from '@agent-tables/engine'
import { isoDateTime, stored, text } from '@agent-tables/engine/schema'
import { Context, Effect, Layer, Schema } from 'effect'
import { type Fails, orRefuse, refuse } from '../data/refusals.ts'
import { csvOf } from '../rules/csv.ts'
import type { Kept } from '../rules/files.ts'
import type { MapTiles } from '../rules/maps.ts'
import { momentOf } from '../rules/moments.ts'
import type { Actor } from '../rules/people.ts'
import { newId, printOf } from '../rules/tokens.ts'
import { Bases } from './bases.ts'
import { Changes } from './changes.ts'
import { Crowd } from './crowd.ts'
import { Files } from './files.ts'
import { Limits } from './limits.ts'
import { mayPassOn, stillShows, viewToPassOn } from './passing-on.ts'
import { hashPassword, passwordMatches } from './passwords.ts'
import { Time } from './time.ts'
import { turnFor } from './turn-for.ts'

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
export interface LinkShown {
  readonly id: string
  readonly table: string
  readonly view: string
  readonly name: string
  /** Not there if the key that it was made with is lost. */
  readonly address?: string
  readonly embed?: string
  readonly hasPassword: boolean
  readonly ends?: string
  readonly csv: boolean
  readonly madeBy: string
  readonly created: string
  readonly problem?: string
}
/** The same words for a wrong, a removed and an ended link, so nobody learns which it was. */
const notThere = () =>
  refuse('not_there', 'This link does not work, or no longer. Ask whoever gave it to you for a new one')
const noLink = () => refuse('not_there', 'There is no such link')
const noCsv = () => refuse('invalid', 'A chart cannot be downloaded as CSV. Share a grid of the same records for that')
const endsAt = (ends: string | null | undefined, now: number) => {
  if (ends == null) return Effect.succeed(null)
  const at = Date.parse(ends)
  return at > now ? Effect.succeed(at) : refuse('invalid', 'The end has to be in the future')
}

/**
 * Links that show one view to whoever has them, without an account.
 *
 * Only a print of the secret in a link is in the database. The secret itself is made from the ID of the link with
 * a key that is kept outside the database, so an editor can copy the link again and a copy of the database lets
 * nobody in. Should that key be lost, links go on working, and only copying one again needs a new address.
 */
export class ViewLinks extends Context.Service<
  ViewLinks,
  {
    readonly list: (actor: Actor, base: string) => Effect.Effect<{ readonly links: readonly LinkShown[] }, Fails>
    readonly add: (
      actor: Actor,
      base: string,
      asked: Settings & { readonly table: string; readonly view: string },
    ) => Effect.Effect<LinkShown, Fails>
    /** Changes what is given. A new address makes the old one stop at once. */
    readonly change: (
      actor: Actor,
      base: string,
      id: string,
      asked: Settings & { readonly newAddress?: boolean | undefined },
    ) => Effect.Effect<LinkShown, Fails>
    readonly remove: (actor: Actor, base: string, id: string) => Effect.Effect<void, Fails>
    /**
     * This and what follows is for visitors, who have the token and nothing else. The view as text to send, with a
     * print of it that stays the same until something changes.
     */
    readonly read: (
      token: string,
      pass: string,
    ) => Effect.Effect<{ readonly print: string; readonly text: string }, Fails>
    /** Takes the password and gives a pass for a while. */
    readonly open: (token: string, password: string, visitor: string) => Effect.Effect<{ readonly pass: string }, Fails>
    readonly csv: (token: string, pass: string) => Effect.Effect<string, Fails>
    /** Only a file that the view shows, and not any file of the base. Its content comes from `Files.content`. */
    readonly file: (token: string, pass: string, id: string) => Effect.Effect<Kept, Fails>
  }
>()('tables/ViewLinks') {
  static readonly layer = ({
    key,
    origin,
    maps,
  }: {
    readonly key: string
    readonly origin: string
    readonly maps?: MapTiles | undefined
  }) =>
    Layer.effect(
      ViewLinks,
      Effect.gen(function* () {
        const db = yield* Database,
          bases = yield* Bases,
          changes = yield* Changes,
          crowd = yield* Crowd,
          files = yield* Files,
          time = yield* Time,
          turn = turnFor(changes, crowd),
          quarter = 15 * 60_000,
          // Kept apart, so that many visitors cannot push out what is counted for a link.
          tried = { visitor: new Limits(quarter), link: new Limits(quarter) },
          known = new Map<string, Shown>()

        const signed = (text: string): string => createHmac('sha256', key).update(text).digest('base64url')
        const tokenOf = (id: string, turn: number): string => signed(`link ${id} ${turn}`)
        /** The secret stands after the #, which browsers keep to themselves. So no log and no other site gets it. */
        const address = (token: string, path = '/'): string => `${origin}${path}#view/${token}`

        const list = Effect.fn('ViewLinks.list')(function* (actor: Actor, base: string) {
          const { tables } = (yield* mayPassOn(bases, actor, base, 'editor')).base,
            names = new Map((yield* bases.people(base)).map(({ id, name }) => [id, name])),
            isPublic = yield* bases.mayBePublic(base),
            rows = yield* db.all('SELECT * FROM view_links WHERE base = $1 ORDER BY created, id', [base]),
            all = rows.map((one) => rowIn(one)),
            shows = yield* stillShows(
              bases,
              base,
              all.map(({ person }) => person),
            ),
            now = yield* time.now
          const links = all.map((link): LinkShown => {
            const table = tables[link.in_table],
              view = table?.views[link.view],
              token = tokenOf(link.id, link.turn),
              isKnown = printOf(token) === link.print,
              problem =
                view === undefined
                  ? 'The view is deleted. The link works again when the view is brought back'
                  : link.ends !== null && link.ends <= now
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
              ...(isKnown ? { address: address(token), embed: address(token, '/embed/') } : {}),
              hasPassword: link.password !== null,
              ...(link.ends === null ? {} : { ends: momentOf(link.ends) }),
              csv: link.csv,
              madeBy: names.get(link.person) ?? 'Somebody who has left',
              created: link.created,
              ...(problem === undefined ? {} : { problem }),
            }
          })
          return { links }
        })
        const one = Effect.fnUntraced(function* (actor: Actor, base: string, id: string) {
          const { links } = yield* list(actor, base)
          return links.find((link) => link.id === id) ?? (yield* noLink())
        })

        const shownBy = Effect.fnUntraced(function* (link: Row): Effect.fn.Return<Shown | undefined, Fails> {
          const from = (yield* bases.wholeOpen(link.base))?.base,
            table = from?.tables[link.in_table],
            view = table?.views[link.view]
          if (from === undefined || table === undefined || view === undefined) return undefined
          const place = `${link.base} ${table.id} ${view.id}`,
            minute = Math.floor((yield* time.now) / 60_000),
            last = known.get(place)
          if (last?.from === from && last.minute === minute) return last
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
          known.delete(place)
          known.set(place, shown)
          for (const [oldest] of known) {
            if (known.size <= mostKept) break
            known.delete(oldest)
          }
          return shown
        })
        const findLink = Effect.fnUntraced(function* (token: string) {
          const found = yield* db.one('SELECT * FROM view_links WHERE print = $1', [printOf(token)]),
            link = found === undefined ? undefined : rowIn(found)
          if (link === undefined || (link.ends !== null && link.ends <= (yield* time.now))) return yield* notThere()
          yield* crowd.load(link.base)
          if (!(yield* stillShows(bases, link.base, [link.person]))(link.person)) return yield* notThere()
          return { link, shown: (yield* shownBy(link)) ?? (yield* notThere()) }
        })
        /** Says that a password was right, until then. A new password or address ends it. */
        const passFor = (link: Row, until: number): string =>
          `${until}.${signed(`pass ${link.print} ${link.password} ${until}`)}`
        const isOpen = (now: number, link: Row, pass: string): boolean => {
          if (link.password === null) return true
          const until = Number(pass.split('.', 1)[0])
          if (!(until > now)) return false
          const [mine, theirs] = [passFor(link, until), pass].map((one) => createHash('sha256').update(one).digest())
          return mine !== undefined && theirs !== undefined && timingSafeEqual(mine, theirs)
        }
        const opened = Effect.fnUntraced(function* (token: string, pass: string) {
          const found = yield* findLink(token)
          return isOpen(yield* time.now, found.link, pass)
            ? found
            : yield* refuse('not_allowed', 'This view needs its password first')
        })

        return ViewLinks.of({
          list,
          add: Effect.fn('ViewLinks.add')(function* (actor, base, asked) {
            const password = asked.password == null ? null : yield* hashPassword(asked.password),
              id = newId('l_')
            // Here and in `change`, every refusal comes before the one thing that is written.
            yield* turn(actor, base, () =>
              Effect.gen(function* () {
                const { table, view } = yield* viewToPassOn(bases, actor, { base, ...asked }, 'editor')
                yield* bases.mayPublish(actor, base)
                if (asked.csv === true && view.kind === 'chart') return yield* noCsv()
                const kept = yield* db.one<{ count: number }>(
                  'SELECT count(*) AS count FROM view_links WHERE base = $1',
                  [base],
                )
                if (Number(kept?.count) >= mostLinks)
                  return yield* refuse('too_many', `A base has at most ${mostLinks} links. Remove one first`)
                const now = yield* time.now,
                  ends = yield* endsAt(asked.ends, now)
                yield* db.run('INSERT INTO view_links VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8, $9, $10)', [
                  ...[id, base, table.id, view.id, printOf(tokenOf(id, 0)), actor.person.id],
                  ...[momentOf(now), ends, password, asked.csv === true],
                ])
              }),
            )
            return yield* one(actor, base, id)
          }),
          change: Effect.fn('ViewLinks.change')(function* (actor, base, id, asked) {
            const password = asked.password == null ? null : yield* hashPassword(asked.password)
            yield* turn(actor, base, () =>
              Effect.gen(function* () {
                const may = yield* mayPassOn(bases, actor, base, 'editor')
                yield* bases.mayPublish(actor, base)
                const found = yield* db.one('SELECT * FROM view_links WHERE base = $1 AND id = $2', [base, id])
                if (found === undefined) return yield* noLink()
                const old = rowIn(found)
                if (asked.csv === true && may.base.tables[old.in_table]?.views[old.view]?.kind === 'chart')
                  return yield* noCsv()
                const ends = asked.ends === undefined ? old.ends : yield* endsAt(asked.ends, yield* time.now),
                  turn = asked.newAddress === true ? old.turn + 1 : old.turn
                // Whoever changes a link that has stopped answers for it from then on.
                const shows = yield* stillShows(bases, base, [old.person])
                yield* db.run(
                  'UPDATE view_links SET print = $1, turn = $2, ends = $3, password = $4, csv = $5, person = $6 WHERE id = $7',
                  [
                    ...[asked.newAddress === true ? printOf(tokenOf(id, turn)) : old.print, turn, ends],
                    ...[asked.password === undefined ? old.password : password, asked.csv ?? old.csv],
                    ...[shows(old.person) ? old.person : actor.person.id, id],
                  ],
                )
              }),
            )
            return yield* one(actor, base, id)
          }),
          remove: Effect.fn('ViewLinks.remove')(function* (actor, base, id) {
            yield* mayPassOn(bases, actor, base, 'editor')
            if ((yield* db.run('DELETE FROM view_links WHERE base = $1 AND id = $2', [base, id])) === 0)
              return yield* noLink()
          }),
          read: Effect.fn('ViewLinks.read')(function* (token, pass) {
            const { link, shown } = yield* findLink(token)
            if (!isOpen(yield* time.now, link, pass)) return { print: 'locked', text: '{"locked":true}' }
            const about = `"csv":${link.csv},${maps === undefined ? '' : `"maps":${JSON.stringify(maps)},`}`
            return { print: printOf(`${about} ${shown.print}`), text: `{${about}"base":${shown.text}}` }
          }),
          open: Effect.fn('ViewLinks.open')(function* (token, password, visitor) {
            const { link } = yield* findLink(token)
            if (link.password === null) return { pass: '' }
            const own = `${link.id} ${visitor}`,
              now = yield* time.now
            // Counted before the password is checked, so that tries sent at the same time all count.
            if (!tried.visitor.take(now, own, tries.visitor) || !tried.link.take(now, link.id, tries.link))
              return yield* refuse('too_many', 'Too many tries. Wait 15 minutes and try again')
            if (!(yield* passwordMatches(password, link.password)))
              return yield* refuse('not_allowed', 'The password is wrong')
            // One that was right does not count. The others still do, so it does not help somebody who guesses.
            tried.visitor.giveBack(own)
            tried.link.giveBack(link.id)
            return { pass: passFor(link, (yield* time.now) + passLasts) }
          }),
          csv: Effect.fn('ViewLinks.csv')(function* (token, pass) {
            const { link, shown } = yield* opened(token, pass)
            if (!link.csv) return yield* refuse('not_allowed', 'This view cannot be downloaded')
            return yield* orRefuse(csvOf(shown.base, link.in_table, link.view))
          }),
          file: Effect.fn('ViewLinks.file')(function* (token, pass, id) {
            const { link, shown } = yield* opened(token, pass),
              file = shown.files.get(id),
              kept = file === undefined ? undefined : yield* files.find(link.base, id)
            return file === undefined || kept === undefined
              ? yield* refuse('not_there', 'There is no such file in this view')
              : { ...kept, file }
          }),
        })
      }),
    )
}
