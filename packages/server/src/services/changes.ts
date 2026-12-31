import { Database } from '@agent-kit/database/effect'
import {
  atLeast,
  type Base,
  type Both,
  broughtBack,
  type Change,
  type Done,
  filesNamed,
  idsFrom,
  isLimited,
  isRefusal,
  type LinkedView,
  type LiveEvent,
  limitedRequest,
  limitedUndo,
  meet,
  mentionsIn,
  type Put,
  type RawEdit,
  type Role,
  Sight,
  seenChange,
  showsMore,
  type Table,
  takenBack,
  trashName,
  undoOf,
  wasAt,
} from '@agent-tables/engine'
import { Context, Effect, Layer } from 'effect'
import { type Fails, orRefuse, refuse } from '../data/refusals.ts'
import { type Author, before, isGone, isTheirs, requestIn, withSameRules } from '../rules/changes.ts'
import { notAdded } from '../rules/files.ts'
import { moment } from '../rules/moments.ts'
import { type Actor, connectionOf } from '../rules/people.ts'
import { newId } from '../rules/tokens.ts'
import { Bases, mayNotPublish, notAll, type OpenBase } from './bases.ts'
import { Crowd } from './crowd.ts'
import { Files } from './files.ts'
import { changeIn, type Held, OpenBases } from './open-bases.ts'
import { type Gone, type Reader, Trail } from './trail.ts'
import { Turns } from './turns.ts'

interface Operation {
  readonly intent: string
  readonly fingerprint: string
}
export interface Said {
  readonly operation?: Operation | undefined
  readonly connection?: string | undefined
  readonly changeId: string
  readonly says: string
  readonly undoes?: string | undefined
}
interface Saved {
  readonly change: Change
  readonly before: Base
  readonly after: Base
}
/** What a change looks like depends on who looks. */
type News = (person: string, role: Role) => LiveEvent
/** What happened to a base. Who has it open is told what that means for them. */
export type Happened =
  { readonly kind: 'changed'; readonly news: News } | { readonly kind: 'renamed' | 'shared' | 'deleted' }
/** Hears of everything in the order in which it happened, so what comes next in this base waits for it. */
export type Listener = (base: string, happened: Happened) => Effect.Effect<void, Fails>
/** What is left to do once a change is saved. Whoever made the change waits for it. */
export type Then = Effect.Effect<void, Fails>
/**
 * Notes what follows from a change, in the same transaction, so that neither is ever there without the other. Gets the
 * base before and after it.
 */
export type Watcher = (
  base: string,
  change: Change,
  before: Base,
  after: Base,
) => Effect.Effect<Then | undefined, Fails>
/** Works out a change of the base as it is now. */
export type Make = (held: Held) => Effect.Effect<Done, Fails>
/** One turn with a base, in which nobody else changes it. All of it happens or nothing: it is one transaction. */
export interface Turn {
  /** Saves one change. The same changeId from the same author happens once. A change that is refused leaves nothing. */
  readonly write: (author: Author, said: Said, make: Make) => Effect.Effect<Change, Fails>
}
export interface Trash {
  readonly items: readonly (ReturnType<typeof trashName> & {
    readonly item: string
    readonly byName: string
    readonly at: string
  })[]
  readonly count: number
  readonly next?: number
}

const mostRecords = 100_000

/** Everything that changes a base, one after another, and who hears of it. */
export class Changes extends Context.Service<
  Changes,
  {
    /** Whoever listens is told in the order in which they said so. */
    readonly listen: (listener: Listener) => void
    readonly watch: (watcher: Watcher) => void
    /** Tells everybody who listens. In a turn with the base. */
    readonly tell: (base: string, happened: Happened) => Effect.Effect<void>
    /** Something else that has to happen between two changes. */
    readonly between: <A, E, R>(base: string, work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
    /**
     * Takes a turn with the base. Whatever is saved in it is told once all of it is certain, and before the next turn.
     * Then follows what a change sets off, which takes turns of its own. If the work fails, nothing of it is saved.
     */
    readonly alone: <A, E, R>(
      base: string,
      work: (turn: Turn) => Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | Fails, R>
    /** Saves one change and tells everybody. The same changeId from the same author happens once. */
    readonly write: (author: Author, base: string, said: Said, make: Make) => Effect.Effect<Change, Fails>
    /** Named edits, from a page or an agent. They are refused where they meet a change that the author had not seen. */
    readonly edit: (
      actor: Actor,
      base: string,
      sent: {
        readonly changeId: string
        readonly says: string
        readonly session: string
        readonly edits: readonly RawEdit[]
        readonly baseRevision: number
        readonly operation?: Operation | undefined
      },
    ) => Effect.Effect<Change, Fails>
    /** What became of an edit with this intent. */
    readonly outcome: (
      actor: Actor,
      base: string,
      intent: string,
    ) => Effect.Effect<{ readonly change: string; readonly revision: number; readonly status: 'committed' }, Fails>
    readonly undo: (
      actor: Actor,
      base: string,
      sent: { readonly changeId: string; readonly session: string; readonly undoes: string },
    ) => Effect.Effect<Change, Fails>
    /** What was deleted in the last 30 days and is still gone, newest first. */
    readonly trash: (actor: Actor, base: string, after?: number, limit?: number) => Effect.Effect<Trash, Fails>
    /** Puts things from the trash back, as one new change that can be undone. It sets off no workflows. */
    readonly bringBackFromTrash: (
      actor: Actor,
      base: string,
      sent: { readonly items: readonly string[]; readonly changeId: string; readonly session: string },
    ) => Effect.Effect<{ readonly change: Change; readonly missing: readonly string[] }, Fails>
    /** Puts the base back as it was, as one new change that can be undone. */
    readonly restore: (actor: Actor, base: string, revision: number, changeId: string) => Effect.Effect<Change, Fails>
  }
>()('tables/Changes') {
  static readonly layer = Layer.effect(
    Changes,
    Effect.gen(function* () {
      const db = yield* Database,
        bases = yield* Bases,
        crowd = yield* Crowd,
        files = yield* Files,
        kept = yield* OpenBases,
        trail = yield* Trail,
        turns = yield* Turns,
        listeners = new Set<Listener>(),
        watchers = new Set<Watcher>()

      const tell = Effect.fnUntraced(function* (base: string, happened: Happened) {
        for (const listener of listeners)
          yield* listener(base, happened).pipe(
            Effect.ignoreCause({ log: 'Error', message: `Not everybody heard what happened to base ${base}:` }),
          )
      })
      const seenBy = (sight: Sight, { change, before, after }: Saved): Change => {
        const both = (whole: Base): Both => ({ whole, seen: sight.of(whole) })
        return seenChange(change, both(before), both(after), sight)
      }
      /** What a page of this person is told about a change. */
      const news = (base: string, person: string, role: Role, saved: Saved): LiveEvent => {
        const { change, before, after } = saved,
          [was, is] = [isLimited(before, role), isLimited(after, role)]
        // With other rules it is another base for them.
        if (was !== is || ((was || is) && change.puts.some(({ at }) => at.endsWith('/access'))))
          return { kind: 'anew', revision: change.revision }
        return { kind: 'changed', change: seenBy(bases.sight(base, person, role), saved) }
      }
      const newsOf = (base: string, saved: Saved): News => {
        const told = new Map<string, LiveEvent>()
        return (person, role) => {
          const key = `${person} ${role}`,
            event = told.get(key) ?? news(base, person, role, saved)
          told.set(key, event)
          return event
        }
      }

      /** The change that was made before with this key or this ID, if there is one. */
      const madeBefore = Effect.fnUntraced(function* (
        base: string,
        { by }: Author,
        { operation, connection = '', changeId }: Said,
      ): Effect.fn.Return<Change | undefined, Fails> {
        if (operation) {
          const receipt = yield* db.one<{ fingerprint: string; content: string }>(
            `SELECT r.fingerprint, c.content FROM edit_receipts r JOIN changes c ON c.base = r.base AND c.revision = r.revision
             WHERE r.base = $1 AND r.actor = $2 AND r.connection = $3 AND r.intent = $4`,
            [base, by, connection, operation.intent],
          )
          if (receipt)
            return receipt.fingerprint === operation.fingerprint
              ? changeIn({ ...receipt })
              : yield* refuse('changed_since', 'Operation key already used with different input')
        }
        const earlier = yield* db.one('SELECT content FROM changes WHERE base = $1 AND by = $2 AND change_id = $3', [
          ...[base, by, changeId],
        ])
        return earlier === undefined ? undefined : changeIn(earlier)
      })
      const save = Effect.fnUntraced(function* (
        base: string,
        author: Author,
        said: Said,
        make: Make,
        saved: Saved[],
        thens: Then[],
      ): Effect.fn.Return<Change, Fails> {
        const earlier = yield* madeBefore(base, author, said)
        if (earlier !== undefined) return earlier
        const { changeId, says, undoes, operation, connection = '' } = said,
          held = yield* bases.whole(base),
          made = yield* make(held)
        const count = Object.values(made.base.tables).reduce((sum, table) => sum + Object.keys(table.records).length, 0)
        if (count > mostRecords) return yield* refuse('too_large', `A base holds at most ${mostRecords} records`)
        yield* files.allow(base, made.puts)
        const change: Change = {
          id: newId('h_'),
          revision: held.revision + 1,
          changeId,
          ...author,
          at: yield* moment,
          ...(undoes === undefined ? {} : { undoes }),
          says,
          puts: made.puts,
        }
        const { id, revision, at } = change
        yield* db.run('INSERT INTO changes VALUES ($1, $2, $3, $4, $5, $6)', [
          ...[base, revision, id, changeId, author.by, JSON.stringify(change)],
        ])
        if (operation)
          yield* db.run('INSERT INTO edit_receipts VALUES ($1, $2, $3, $4, $5, $6)', [
            ...[base, author.by, connection, operation.intent, operation.fingerprint, revision],
          ])
        yield* db.run('UPDATE bases SET revision = $1, updated = $2 WHERE id = $3', [revision, at, base])
        yield* kept.snapshotIfTime(base, { base: made.base, revision })
        for (const watcher of watchers) {
          const then = yield* watcher(base, change, held.base, made.base)
          if (then !== undefined) thens.push(then)
        }
        saved.push({ change, before: held.base, after: made.base })
        return change
      })
      /** `saved` gets the changes. */
      const turn = Effect.fnUntraced(function* <A, E, R>(
        base: string,
        work: (turn: Turn) => Effect.Effect<A, E, R>,
        saved: Saved[],
      ) {
        const thens: Then[] = []
        const done = yield* turns.take(
          base,
          Effect.gen(function* () {
            const done = yield* turns.transaction(
              base,
              work({ write: (author, said, make) => save(base, author, said, make, saved, thens) }),
            )
            for (const one of saved) {
              kept.keep(base, { base: one.after, revision: one.change.revision })
              yield* tell(base, { kind: 'changed', news: newsOf(base, one) })
            }
            return done
          }),
        )
        for (const then of thens) yield* then
        return done
      })
      const alone = <A, E, R>(base: string, work: (turn: Turn) => Effect.Effect<A, E, R>) => turn(base, work, [])

      /**
       * Why a change may not be made, if people without an account would see more after it. Undo and an earlier version
       * can do that too.
       */
      const mayShow = Effect.fnUntraced(function* (
        actor: Actor,
        base: string,
        before: Base,
        after: Base,
      ): Effect.fn.Return<void, Fails> {
        if (Object.values(after.forms).some(({ id, open }) => open && !before.forms[id]?.open))
          return yield* bases.mayPublish(actor, base)
        if (actor.mayPublish) return
        // A link that has ended counts as well, because it can get a new end. Whoever made it and is gone still sees
        // nothing more than a viewer.
        const links = yield* db.all<{ in_table: string; view: string; role: string }>(
          `SELECT DISTINCT l.in_table, l.view, coalesce(c.role, 'viewer') AS role FROM view_links l
           LEFT JOIN crowd c ON c.base = l.base AND c.person = l.person WHERE l.base = $1`,
          [base],
        )
        const shown = links.map(({ in_table, view, role }) => ({ table: in_table, view, role }) as LinkedView)
        if (showsMore(before, after, shown)) return yield* mayNotPublish()
      })
      /** A change by somebody, who gets back what they may see of it. */
      const by = Effect.fnUntraced(function* (
        actor: Actor,
        base: string,
        said: Said & { readonly session: string },
        /** Gets all of the base, and the base as the person sees it. Gives the steps for all of it. */
        make: (whole: Base, now: OpenBase) => Effect.Effect<Done, Fails>,
      ): Effect.fn.Return<Change, Fails> {
        const may = yield* bases.access(actor, base, 'commenter'),
          { id } = actor.person,
          author = { by: id, byName: actor.shownAs, via: actor.via, session: said.session },
          changes: Saved[] = []
        const done = yield* turn(
          base,
          ({ write }) =>
            write(
              author,
              { ...said, connection: connectionOf(actor) },
              Effect.fnUntraced(function* ({ base: whole }): Effect.fn.Return<Done, Fails> {
                const made = yield* make(whole, yield* bases.open(actor, base))
                yield* mayShow(actor, base, whole, made.base)
                return made
              }),
            ),
          changes,
        )
        const [saved] = changes
        if (saved !== undefined) return seenBy(bases.sight(base, id, may), saved)
        // It was made before, and is asked for again.
        const now = yield* bases.whole(base)
        let after = now.base
        for (const later of (yield* kept.changesAfter(base, done.revision, now.revision)).toReversed())
          after = before(after, later)
        return seenBy(new Sight(id, may), { change: done, before: before(after, done), after })
      })
      /** Refuses a mention of somebody who is not a member. Those who have left may stay in old text. */
      const mayMention = Effect.fnUntraced(function* (
        base: string,
        before: Base,
        { base: after, puts }: Done,
      ): Effect.fn.Return<void, Fails> {
        const comments = new Set(puts.flatMap(({ at }) => (at.startsWith('comments/') ? [at.split('/')[1] ?? ''] : [])))
        const named = [...comments].flatMap((id) => {
          const old = mentionsIn(before.comments[id]?.text ?? '')
          return mentionsIn(after.comments[id]?.text ?? '').filter((person) => !old.includes(person))
        })
        if (named.length === 0) return
        const roles = yield* crowd.rolesOf(base, named),
          nobody = named.find((person) => !roles.has(person))
        if (nobody !== undefined) return yield* refuse('not_there', `There is no ${nobody} in this base to mention`)
      })
      /** What was deleted since everything was open to this person, without the personal views of others. */
      const goneFor = Effect.fnUntraced(function* (actor: Actor, base: string, open: OpenBase, reader: Reader) {
        const until = yield* bases.hiddenUntil(base, open),
          gone = (yield* trail.gone(base, open.revision)).filter(({ revision }) => revision > until),
          isView = ({ place }: Gone) => place.includes('/views/')
        yield* reader.load(gone.filter(isView).map(({ revision }) => revision))
        return gone.filter(
          (one) => !isView(one) || !isTheirs(wasAt(reader.change(one.revision).puts, one.place), actor.person.id),
        )
      })

      return Changes.of({
        ...{ tell, alone, between: turns.take },
        listen: (listener) => void listeners.add(listener),
        watch: (watcher) => void watchers.add(watcher),
        write: (author, base, said, make) => alone(base, ({ write }) => write(author, said, make)),
        edit: (actor, base, sent) =>
          by(
            actor,
            base,
            sent,
            Effect.fnUntraced(function* (whole, now): Effect.fn.Return<Done, Fails> {
              const { role: may, limited } = now,
                at = yield* moment
              const context = () => ({
                id: idsFrom(sent.changeId),
                by: actor.person.id,
                byName: actor.shownAs,
                isOwner: may === 'owner',
                now: at,
              })
              const both = { whole, seen: now.base },
                asked = limited
                  ? limitedRequest(both, sent.edits, context(), may)
                  : requestIn(both, sent.edits, context, may)
              if (isRefusal(asked))
                return yield* asked.refused === 'no_change' && sent.baseRevision < now.revision
                  ? refuse(
                      'no_change',
                      `${asked.message}, but the base has changed since revision ${sent.baseRevision}. Look at it again first`,
                    )
                  : orRefuse(asked)
              const done = asked.whole ?? asked.seen,
                // Whoever names a file that they cannot see gets the same answer as for one that is not there.
                named = limited ? filesNamed(asked.seen.puts.map(({ after }) => after)) : []
              for (const { id, name } of named)
                if (!(yield* bases.seesFile(actor, base, now, id))) return yield* orRefuse(notAdded(name))
              yield* mayMention(base, now.base, asked.seen)
              const since = yield* kept.changesAfter(base, sent.baseRevision, now.revision)
              const met = since.find(
                (change) => (actor.via === 'agent' || change.session !== sent.session) && meet(done.puts, change.puts),
              )
              return met === undefined
                ? done
                : yield* refuse(
                    'changed_since',
                    `${limited ? 'Somebody' : met.byName} changed this in the meantime. Look at it again first`,
                  )
            }),
          ),
        outcome: Effect.fn('Changes.outcome')(function* (actor, base, intent) {
          yield* bases.access(actor, base, 'commenter')
          const row = yield* db.one<{ id: string; revision: number }>(
            `SELECT c.id, c.revision FROM edit_receipts r JOIN changes c ON c.base = r.base AND c.revision = r.revision
             WHERE r.base = $1 AND r.actor = $2 AND r.connection = $3 AND r.intent = $4`,
            [base, actor.person.id, connectionOf(actor), intent],
          )
          if (!row) return yield* refuse('not_there', 'No visible outcome for this operation')
          return { change: String(row.id), revision: Number(row.revision), status: 'committed' as const }
        }),
        undo: (actor, base, sent) =>
          by(
            actor,
            base,
            { ...sent, says: 'Undo' },
            Effect.fnUntraced(function* (whole, { base: seen, role: may, limited }): Effect.fn.Return<Done, Fails> {
              if (!atLeast(may, 'commenter')) return yield* refuse('not_allowed', 'You can only look at this base')
              const row = yield* db.one('SELECT content FROM changes WHERE base = $1 AND id = $2', [base, sent.undoes]),
                change = row === undefined ? undefined : changeIn(row)
              if (change === undefined) return yield* refuse('not_there', 'There is no such change')
              if (change.by !== actor.person.id && limited)
                return yield* refuse('not_allowed', 'You can undo only what you changed yourself')
              if (change.by !== actor.person.id)
                return yield* refuse('not_allowed', `${change.byName} made this change. You can undo your own`)
              // Somebody who may only comment now can still have edits from before.
              if (!atLeast(may, 'editor') && change.puts.some(({ at }) => !at.startsWith('comments/')))
                return yield* refuse('not_allowed', `You are ${may} of this base, and this needs editor`)
              if (limited) {
                const sight = bases.sight(base, actor.person.id, may)
                return yield* orRefuse(
                  limitedUndo({ whole, seen }, change, (then) => sight.of(then), actor.person.id, may),
                )
              }
              return yield* orRefuse(withSameRules(may, whole, undoOf(whole, change)))
            }),
          ),
        trash: Effect.fn('Changes.trash')(function* (
          actor: Actor,
          base: string,
          after: number = 0,
          limit: number = 100,
        ): Effect.fn.Return<Trash, Fails> {
          const open = yield* bases.openAll(actor, base, 'viewer', 'you cannot look into its trash. Ask an owner'),
            { base: now } = open,
            reader = trail.reader(base),
            all = (yield* goneFor(actor, base, open, reader)).filter(({ place }) => isGone(now, place)),
            shown = all.slice(after, after + limit).map((one) => {
              const home = one.place.split('/').slice(0, 2).join('/')
              return { ...one, home, table: all.find(({ place }) => place === home && place !== one.place) }
            })
          yield* reader.load(shown.flatMap(({ revision, table }) => [revision, ...(table ? [table.revision] : [])]))
          const items = shown.map(({ place, revision, at, home, table }) => {
            const { byName, puts } = reader.change(revision)
            const of =
              table === undefined
                ? undefined
                : ((wasAt(reader.change(table.revision).puts, home) as unknown as Table | null) ?? undefined)
            return { item: place, ...trashName(now, { place, puts }, of), byName, at }
          })
          return { items, count: all.length, ...(after + limit < all.length ? { next: after + limit } : {}) }
        }),
        bringBackFromTrash: Effect.fn('Changes.bringBackFromTrash')(function* (
          actor,
          base,
          { items, changeId, session },
        ) {
          let missing: readonly string[] = []
          const change = yield* by(
            actor,
            base,
            { changeId, session, says: 'Bring back from the trash', undoes: 'trash' },
            Effect.fnUntraced(function* (now, open): Effect.fn.Return<Done, Fails> {
              if (!atLeast(open.role, 'editor'))
                return yield* refuse('not_allowed', 'Only editors can bring things back')
              if (open.limited) return yield* notAll('you cannot bring things back. Ask an owner')
              const wanted = new Set(items),
                reader = trail.reader(base),
                found = (yield* goneFor(actor, base, open, reader)).filter(({ place }) => wanted.has(place))
              if (found.length < wanted.size)
                return yield* refuse('not_there', 'That is not in the trash. It keeps things for 30 days')
              yield* reader.load(found.map(({ revision }) => revision))
              const done = yield* orRefuse(
                broughtBack(
                  now,
                  found.map(({ place, revision }) => ({ place, puts: reader.change(revision).puts })),
                ),
              )
              missing = done.missing
              return done
            }),
          )
          return { change, missing }
        }),
        restore: (actor, base, revision, changeId) =>
          by(
            actor,
            base,
            { changeId, session: 'restore', says: `Restore version ${revision}`, undoes: `revision ${revision}` },
            Effect.fnUntraced(function* (now, open): Effect.fn.Return<Done, Fails> {
              const { role: may, limited } = open
              if (!atLeast(may, 'editor'))
                return yield* refuse('not_allowed', 'Only editors can restore an earlier version')
              if (limited || revision < (yield* bases.hiddenUntil(base, open)))
                return yield* notAll('you cannot restore this version. Ask an owner')
              const puts: Put[] = []
              let back = now
              for (const change of (yield* kept.changesAfter(base, revision, open.revision)).toReversed()) {
                const done = yield* orRefuse(takenBack(back, change))
                puts.push(...done.puts)
                back = done.base
              }
              return puts.length === 0
                ? yield* refuse('invalid', 'The base is at this version already')
                : yield* orRefuse(withSameRules(may, now, { base: back, puts }))
            }),
          ),
      })
    }),
  )
}
