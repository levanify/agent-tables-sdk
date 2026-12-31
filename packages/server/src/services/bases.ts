import type { Share } from '@agent-access/client/effect'
import { Database } from '@agent-kit/database/effect'
import {
  atLeast,
  emptyBase,
  find,
  isAboutOthersViews,
  isLimited,
  type KnownPerson,
  type LiveEvent,
  type RecordChange,
  type Role,
  recordChange,
  roles,
  Sight,
  seenInHistory,
  type Table,
} from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { Context, Effect, Layer, Schema } from 'effect'
import { type Fails, isRefused, orRefuse, refuse } from '../data/refusals.ts'
import { rulesIn } from '../rules/changes.ts'
import { hasFile, type Kept } from '../rules/files.ts'
import { type Actor, mayOnlyRead } from '../rules/people.ts'
import { Crowd } from './crowd.ts'
import { Files } from './files.ts'
import { changeIn, type Held, OpenBases } from './open-bases.ts'
import { Trail } from './trail.ts'

/** A base as one person gets it, with only what they may see. */
export interface OpenBase extends Held {
  readonly role: Role
  /** Whether some of it is not theirs to see or change. */
  readonly limited: boolean
}
export interface RecordAsked {
  readonly table: string
  readonly record: string
  /** Only changes before this revision. */
  readonly before?: number | undefined
  readonly limit?: number | undefined
}
export interface Listed {
  readonly id: string
  readonly title: string
  readonly updated: string
  readonly revision: number
  readonly role: Role
}
type Said = Omit<ReturnType<typeof changeIn>, 'puts' | 'session' | 'changeId'>

const sightsAtOnce = 1_000
const roleIn = stored(Schema.Literals(roles))
export const noBase = () => refuse('not_there', 'There is no such base, or you have no access to it')
export const notAll = (what: string) => refuse('not_allowed', `Not all of this base is open to you, so ${what}`)
/**
 * The one rule about people without an account: whatever shows them more needs `publish`. That is a public link, an
 * open form, more of a base in one of these, and another password for a form or none.
 */
export const mayNotPublish = () =>
  refuse(
    'not_allowed',
    'This agent may not open anything to people without an account. Its person can do it, or connect it again and let it publish',
  )

/** Who may do what in a base, and what they see of it and its past. */
export class Bases extends Context.Service<
  Bases,
  {
    /**
     * What was last heard of the roles of these people, for work that nobody asks for at the moment. What somebody
     * asks for themselves goes through `access`.
     */
    readonly rolesOf: (base: string, people: readonly string[]) => Effect.Effect<ReadonlyMap<string, Role>, Fails>
    /** The base as each of these people sees it now, without them asking: for what they are told. */
    readonly seen: (base: string, people: readonly string[]) => Effect.Effect<ReadonlyMap<string, OpenBase>, Fails>
    /** What the actor may do here, or why they may not. A viewer, if nothing is said that it needs. */
    readonly access: (actor: Actor, base: string, needs?: Role) => Effect.Effect<Role, Fails>
    /** Whether the actor may open something of this base to people without an account. */
    readonly mayPublish: (actor: Actor, base: string) => Effect.Effect<void, Fails>
    /** Asked again each time a form or a link is opened, as an admin can close them all. */
    readonly mayBePublic: (base: string) => Effect.Effect<boolean, Fails>
    /** The base as this person may see it. Everything that answers a person or an agent reads it here. */
    readonly open: (actor: Actor, base: string, needs?: Role) => Effect.Effect<OpenBase, Fails>
    /** The base for something that needs all of it: how it is built, its history or a copy. */
    readonly openAll: (actor: Actor, base: string, needs: Role, what: string) => Effect.Effect<OpenBase, Fails>
    /**
     * All of a base, also what not everybody may see. Only for forms, workflows and storage, which act for nobody.
     * What answers somebody uses open.
     */
    readonly whole: (base: string) => Effect.Effect<Held, Fails>
    /** A base that is not deleted, for forms, which need no account. */
    readonly wholeOpen: (base: string) => Effect.Effect<Held | undefined, Fails>
    readonly list: (actor: Actor) => Effect.Effect<readonly Listed[], Fails>
    /** Those in the trash that this person owns. */
    readonly deleted: (
      actor: Actor,
    ) => Effect.Effect<readonly { readonly id: string; readonly title: string; readonly deleted: string }[], Fails>
    /** Null if the base belongs to one person alone. */
    readonly organization: (base: string) => Effect.Effect<string | null, Fails>
    readonly title: (base: string) => Effect.Effect<string, Fails>
    /** Everybody this base can name. The editor, the edits and the agents all get people from here. */
    readonly people: (base: string) => Effect.Effect<readonly KnownPerson[], Fails>
    readonly shares: (base: string) => Effect.Effect<Share[], Fails>
    /** What a page is told first about a base, and again when that is different. */
    readonly about: (base: string) => Effect.Effect<(role: Role) => LiveEvent, Fails>
    /** A file belongs to one base, and only people who can open that base, and see where the file is in it, get it. */
    readonly readFile: (actor: Actor, base: string, id: string) => Effect.Effect<Kept, Fails>
    readonly seesFile: (actor: Actor, base: string, open: OpenBase, id: string) => Effect.Effect<boolean, Fails>
    /** What somebody's page has to hear when it has the base at this revision. */
    readonly missed: (actor: Actor, base: string, revision: number) => Effect.Effect<readonly LiveEvent[], Fails>
    readonly history: (
      actor: Actor,
      base: string,
      before?: number,
      limit?: number,
    ) => Effect.Effect<readonly Said[], Fails>
    /** What changed in one record, newest first. `next` is for the changes before these. */
    readonly recordHistory: (
      actor: Actor,
      base: string,
      asked: RecordAsked,
    ) => Effect.Effect<{ readonly changes: readonly RecordChange[]; readonly next?: number }, Fails>
    /** Remembers what it worked out for this person last, so the next time only the changes are. */
    readonly sight: (base: string, person: string, role: Role) => Sight
    /**
     * The revision until which something was hidden from this role. What was said and deleted up to there can be
     * about that, also when the rule has gone since, for example with its table.
     */
    readonly hiddenUntil: (base: string, open: OpenBase) => Effect.Effect<number, Fails>
  }
>()('tables/Bases') {
  static readonly layer = Layer.effect(
    Bases,
    Effect.gen(function* () {
      const db = yield* Database,
        crowd = yield* Crowd,
        files = yield* Files,
        trail = yield* Trail,
        kept = yield* OpenBases,
        sights = new Map<string, Sight>(),
        hidden = new Map<string, { readonly upTo: number; readonly until: number }>()
      kept.onClose((base) => {
        for (const key of sights.keys()) if (key.startsWith(`${base} `)) sights.delete(key)
      })

      const sight = (base: string, person: string, role: Role): Sight => {
        const key = `${base} ${person}`
        let sight = sights.get(key)
        if (sight?.role !== role) sight = new Sight(person, role)
        sights.delete(key)
        sights.set(key, sight)
        for (const [oldest] of sights) {
          if (sights.size <= sightsAtOnce) break
          sights.delete(oldest)
        }
        return sight
      }
      const seenAs = (base: string, { base: whole, revision }: Held, person: string, role: Role): OpenBase => ({
        ...{ base: sight(base, person, role).of(whole), revision, role, limited: isLimited(whole, role) },
      })
      const whole = Effect.fnUntraced(function* (base: string) {
        const held = yield* kept.read(base, 'any')
        return held ?? (yield* Effect.die(new Error('This base is not there')))
      })
      const access = Effect.fnUntraced(function* (
        actor: Actor,
        base: string,
        needs: Role = 'viewer',
      ): Effect.fn.Return<Role, Fails> {
        const has = yield* crowd.enter(base, actor.identity)
        if (has === undefined) return yield* noBase()
        if (!atLeast(has, needs))
          return yield* refuse('not_allowed', `You are ${has} of this base, and this needs ${needs}`)
        if (needs !== 'viewer' && !actor.mayEdit) return yield* refuse('not_allowed', mayOnlyRead)
        return has
      })
      const open = Effect.fnUntraced(function* (
        actor: Actor,
        base: string,
        needs: Role = 'viewer',
      ): Effect.fn.Return<OpenBase, Fails> {
        const role = yield* access(actor, base, needs)
        return seenAs(base, yield* whole(base), actor.person.id, role)
      })
      const openAll = Effect.fnUntraced(function* (
        actor: Actor,
        base: string,
        needs: Role,
        what: string,
      ): Effect.fn.Return<OpenBase, Fails> {
        const now = yield* open(actor, base, needs)
        return now.limited ? yield* notAll(what) : now
      })
      const hiddenUntil = Effect.fnUntraced(function* (base: string, { role, revision: now }: OpenBase) {
        if (role === 'owner') return 0
        const key = `${base} ${role}`,
          { upTo, until: known } = hidden.get(key) ?? { upTo: 0, until: 0 }
        let until = known
        for (let before = now + 1; before > upTo; ) {
          const row = yield* db.one(
            `SELECT content FROM changes WHERE base = $1 AND revision > $2 AND revision < $3 AND content LIKE '%access"%'
             ORDER BY revision DESC LIMIT 1`,
            [base, upTo, before],
          )
          if (row === undefined) break
          const { revision, puts } = changeIn(row)
          if (rulesIn(puts).some((access) => isLimited({ ...emptyBase, tables: { t: { access } as Table } }, role))) {
            until = revision
            break
          }
          before = revision
        }
        hidden.set(key, { upTo: now, until })
        return until
      })
      const title = (base: string) =>
        Effect.map(db.one<{ title: string }>('SELECT title FROM bases WHERE id = $1', [base]), (row) =>
          String(row?.title),
        )
      const seesFile = Effect.fnUntraced(function* (
        actor: Actor,
        base: string,
        { base: seen, limited }: OpenBase,
        id: string,
      ) {
        return !limited || hasFile(seen, id) || (yield* files.isNewOf(base, id, actor.person.id))
      })

      return Bases.of({
        ...{ access, open, openAll, whole, title, sight, hiddenUntil, seesFile },
        rolesOf: crowd.rolesOf,
        mayBePublic: crowd.mayBePublic,
        people: crowd.people,
        shares: crowd.shares,
        wholeOpen: (base) => kept.read(base, 'not deleted'),
        seen: Effect.fnUntraced(function* (base, people) {
          const roles = yield* crowd.rolesOf(base, people)
          if (roles.size === 0) return new Map()
          const now = yield* whole(base)
          return new Map([...roles].map(([person, role]) => [person, seenAs(base, now, person, role)]))
        }),
        mayPublish: Effect.fnUntraced(function* (actor, base): Effect.fn.Return<void, Fails> {
          if (!actor.mayPublish) return yield* mayNotPublish()
          if (!(yield* crowd.mayBePublic(base)))
            return yield* refuse(
              'not_allowed',
              'Your organization does not allow opening things to the internet. Ask an admin',
            )
        }),
        list: Effect.fn('Bases.list')(function* (actor) {
          const rows = yield* db.all<Record<string, unknown>>(
            `SELECT b.id, b.title, b.updated, b.revision, s.role FROM bases b JOIN shares s ON s.base = b.id
             WHERE s.principal = ANY($1) AND b.deleted IS NULL ORDER BY b.updated DESC, b.id`,
            [actor.identity.principals],
          )
          const all = rows.map((row) => ({
            id: String(row.id),
            title: String(row.title),
            updated: String(row.updated),
            revision: Number(row.revision),
            role: roleIn(row.role),
          }))
          // Somebody can have a base in more than one way. The best one counts.
          const mine = new Map<string, Listed>()
          for (const base of all) {
            const { role } = mine.get(base.id) ?? base
            mine.set(base.id, atLeast(role, base.role) ? { ...base, role } : base)
          }
          return [...mine.values()]
        }),
        deleted: (actor) =>
          Effect.map(
            db.all<Record<string, unknown>>(
              `SELECT DISTINCT b.id, b.title, b.deleted FROM bases b JOIN shares s ON s.base = b.id
               WHERE s.principal = ANY($1) AND s.role = 'owner' AND b.deleted IS NOT NULL
               ORDER BY b.deleted DESC, b.id`,
              [actor.identity.principals],
            ),
            (rows) =>
              rows.map((row) => ({ id: String(row.id), title: String(row.title), deleted: String(row.deleted) })),
          ),
        organization: (base) =>
          Effect.map(
            db.one<{ organization: string | null }>('SELECT organization FROM bases WHERE id = $1', [base]),
            (row) => row?.organization ?? null,
          ),
        about: Effect.fnUntraced(function* (base) {
          const name = yield* title(base),
            now = yield* whole(base)
          return (role) => ({ kind: 'base', title: name, role, limited: isLimited(now.base, role) })
        }),
        readFile: Effect.fn('Bases.readFile')(function* (actor, base, id): Effect.fn.Return<Kept, Fails> {
          const now = yield* open(actor, base),
            file = yield* files.find(base, id)
          if (file === undefined || !(yield* seesFile(actor, base, now, id)))
            return yield* refuse('not_there', 'There is no such file in this base')
          return file
        }),
        missed: Effect.fnUntraced(function* (actor, base, revision): Effect.fn.Return<readonly LiveEvent[], Fails> {
          const now = yield* Effect.result(open(actor, base))
          if (now._tag === 'Failure') return isRefused(now.failure) ? [] : yield* Effect.fail(now.failure)
          if (now.success.revision <= revision) return []
          const missed = yield* kept.changesAfter(base, revision, now.success.revision),
            { base: all } = yield* whole(base)
          // What the changes in between looked like to them is not known any more.
          const isUnsure =
            now.success.limited ||
            (yield* hiddenUntil(base, now.success)) > revision ||
            missed.some(({ puts }) => isAboutOthersViews(puts, actor.person.id, all))
          return isUnsure
            ? [{ kind: 'anew', revision: now.success.revision }]
            : missed.map((change) => ({ kind: 'changed', change }))
        }),
        history: Effect.fn('Bases.history')(function* (
          actor: Actor,
          base: string,
          before: number = Number.MAX_SAFE_INTEGER,
          limit: number = 50,
        ): Effect.fn.Return<readonly Said[], Fails> {
          const now = yield* openAll(
              ...([actor, base, 'viewer', 'you cannot read its history. The history of a record is there'] as const),
            ),
            { base: all } = yield* whole(base)
          const rows = yield* db.all(
            'SELECT content FROM changes WHERE base = $1 AND revision < $2 AND revision > $3 ORDER BY revision DESC LIMIT $4',
            [base, Math.min(before, now.revision + 1), yield* hiddenUntil(base, now), limit],
          )
          return rows.map((row) => {
            const { puts, session: _session, changeId: _changeId, ...said } = changeIn(row)
            const isPersonal =
              puts.every(({ at }) => /^tables\/[^/]+\/views\//.test(at)) &&
              isAboutOthersViews(puts, actor.person.id, now.base, all)
            return isPersonal ? { ...said, says: 'Changed a personal view' } : said
          })
        }),
        recordHistory: Effect.fn('Bases.recordHistory')(function* (
          actor,
          base,
          { table: name, record, before, limit = 50 },
        ): Effect.fn.Return<{ readonly changes: readonly RecordChange[]; readonly next?: number }, Fails> {
          const seen = yield* open(actor, base),
            { base: now, revision, limited } = seen,
            table = yield* orRefuse(find('table', now.tables, name)),
            until = yield* hiddenUntil(base, seen)
          const noRecord = refuse('not_there', `There is no record ${record} in ${table.name}`)
          if ((limited || until > 0) && table.records[record] === undefined) return yield* noRecord
          const found = yield* trail.changesOf(base, revision, { table: table.id, record, before, limit }),
            changes = found.flatMap((change) => {
              const isOpen = !limited && change.revision > until
              return (
                recordChange(
                  ...([now, table, record] as const),
                  isOpen ? change : seenInHistory(change, now, table.id, record, actor.person.id),
                ) ?? []
              )
            })
          if (changes.length === 0 && before === undefined && table.records[record] === undefined)
            return yield* noRecord
          const last = found.at(-1)
          return { changes, ...(found.length < limit || last === undefined ? {} : { next: last.revision }) }
        }),
      })
    }),
  )
}
