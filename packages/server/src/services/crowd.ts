import { type AccessRefused, type Identity, People, roleFrom, type Share } from '@agent-access/client/effect'
import { Database, type DatabaseError } from '@agent-kit/database/effect'
import { atLeast, type KnownPerson, type Role, roles } from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { Clock, Context, Effect, Layer, Schema } from 'effect'

const role = Schema.Literals(roles),
  share = Schema.Struct({ principal: Schema.String, role }),
  known = Schema.Struct({ person: Schema.String, name: Schema.String, role: Schema.NullOr(role) })
type Known = typeof known.Type
const roleIn = stored(role),
  knownRows = stored(Schema.Array(known)),
  shareRows = stored(Schema.Array(share))
/** What is kept about who can open a base. */
interface About {
  readonly organization: string | null
  readonly shares: readonly Share[]
  readonly there: readonly Known[]
}
/** As long as an identity is remembered, so that everything about one person changes within a minute. */
const fresh = 60_000

interface Behind {
  readonly people: readonly { readonly id: string; readonly name: string }[]
  /** There are more than these. */
  readonly more: boolean
  readonly at: number
}

/**
 * The people behind the shares of a base: whom a record can name, who is told of a comment, who still answers for a
 * link. It is what was last heard, kept with the base, because a change cannot wait for an answer from elsewhere and
 * workflows run when nobody is there. Whoever asks for something themselves is never decided about here, but in
 * `bases.ts`, with what lets them in.
 */
export class Crowd extends Context.Service<
  Crowd,
  {
    readonly shares: (base: string) => Effect.Effect<Share[], DatabaseError>
    /**
     * What lets somebody in now, or nothing if the base is not there. A base is never open to everybody. What is open
     * are its forms and links.
     */
    readonly enter: (base: string, identity: Identity) => Effect.Effect<Role | undefined, DatabaseError>
    /** What lets each of them in now, for many at once. */
    readonly enterAll: (
      base: string,
      identities: readonly Identity[],
    ) => Effect.Effect<readonly (Role | undefined)[], DatabaseError>
    /** What was last heard of the roles of these people in a base that is there. */
    readonly rolesOf: (
      base: string,
      people: readonly string[],
    ) => Effect.Effect<ReadonlyMap<string, Role>, DatabaseError>
    /** Everybody this base can name: who has it, and who had it once. By name. */
    readonly people: (base: string) => Effect.Effect<readonly KnownPerson[], DatabaseError>
    /** Whether the organization of the base lets its people open things to everybody. */
    readonly mayBePublic: (base: string) => Effect.Effect<boolean, DatabaseError>
    readonly isFresh: (base: string) => Effect.Effect<boolean, DatabaseError>
    /** Asks for what we do not know, or not any more. Goes on with what it has if there is no answer. */
    readonly load: (base: string) => Effect.Effect<void, AccessRefused | DatabaseError>
  }
>()('tables/Crowd') {
  static readonly layer = Layer.effect(
    Crowd,
    Effect.gen(function* () {
      const db = yield* Database,
        elsewhere = yield* People,
        // Shared by all bases: many are open to the same organization.
        behind = new Map<string, Behind>(),
        // Who was at a base just now. That is newer than what was heard about everybody.
        met = new Map<string, { readonly identity: Identity; readonly at: number }>(),
        ruled = new Map<string, number>()

      const shares = (base: string) =>
        Effect.map(db.all('SELECT principal, role FROM shares WHERE base = $1', [base]), sharesIn)
      const meet = (base: string, identity: Identity, now: number): void => {
        const key = `${base} ${identity.person.id}`
        met.delete(key)
        met.set(key, { identity, at: now })
        for (const [oldest, { at }] of met) {
          if (now - at < fresh) break
          met.delete(oldest)
        }
      }
      const note = (base: string, person: string, name: string, role: Role) =>
        db.run(
          `INSERT INTO crowd VALUES ($1, $2, $3, $4) ON CONFLICT (base, person) DO UPDATE
           SET name = excluded.name, role = excluded.role
           WHERE crowd.name <> excluded.name OR crowd.role IS DISTINCT FROM excluded.role`,
          [base, person, name, role],
        )
      /** Records can still name them. */
      const leave = (base: string, person: string) =>
        db.run('UPDATE crowd SET role = NULL WHERE base = $1 AND person = $2', [base, person])
      /** What is known about a base in one look. A base that is not there has nobody. */
      const about = Effect.fnUntraced(function* (base: string) {
        const row = yield* db.one(
          `SELECT organization, (SELECT json_agg(json_build_object('principal', principal, 'role', role)) FROM shares
           WHERE base = b.id) AS shares, (SELECT json_agg(json_build_object('person', person, 'name', name, 'role', role))
           FROM crowd WHERE base = b.id) AS there FROM bases b WHERE id = $1`,
          [base],
        )
        return {
          organization: typeof row?.organization === 'string' ? row.organization : null,
          shares: sharesIn((row?.shares ?? []) as readonly object[]),
          there: knownRows(row?.there ?? []),
        } satisfies About
      })
      const isHeard = (base: string, { organization, shares }: About, now: number): boolean =>
        shares.every(({ principal }) => isNew(behind.get(principal)?.at, now)) &&
        (organization === null || isNew(ruled.get(base), now))
      /** Those about whom something else is noted than what was heard. */
      const different = (base: string, { shares, there }: About, at: number): readonly Known[] => {
        const now = new Map<string, { readonly name: string; readonly role: Role }>()
        for (const { principal, role } of shares)
          for (const { id, name } of behind.get(principal)?.people ?? []) {
            const before = now.get(id)
            if (before === undefined || !atLeast(before.role, role)) now.set(id, { name, role })
          }
        const isAll = shares.every(({ principal }) => behind.get(principal)?.more === false),
          left: Known[] = []
        for (const { person, name, role } of there) {
          const seen = met.get(`${base} ${person}`)
          if (seen !== undefined && isNew(seen.at, at)) {
            const has = roleFrom(shares, seen.identity, { sharePublicly: false })
            if (has === null) now.delete(person)
            else now.set(person, { name: seen.identity.person.name, role: has })
          }
          if (isAll && role !== null && !now.has(person)) left.push({ person, name, role: null })
        }
        const before = new Map(there.map((one) => [one.person, one]))
        const noted = [...now].flatMap(([person, { name, role }]) => {
          const was = before.get(person)
          return was?.name === name && was.role === role ? [] : [{ person, name, role }]
        })
        return [...left, ...noted]
      }
      /** Works out everybody's role from what was heard. Most often nothing is different, and nothing is written. */
      const sort = Effect.fnUntraced(function* (base: string, known: About) {
        const now = yield* Clock.currentTimeMillis
        if (different(base, known, now).length === 0) return
        yield* db.transaction(
          Effect.gen(function* () {
            for (const { person, name, role } of different(base, yield* about(base), now))
              yield* role === null ? leave(base, person) : note(base, person, name, role)
          }),
          { lock: `crowd:${base}` },
        )
      })
      /** In an organization of thousands not everybody is listed, so those whom the base knows are asked for alone. */
      const askForTheRest = Effect.fnUntraced(function* (base: string) {
        const known = yield* about(base),
          large = known.shares.filter(({ principal }) => behind.get(principal)?.more === true)
        if (large.length === 0) return
        const listed = new Set(
          known.shares.flatMap(({ principal }) => behind.get(principal)?.people.map(({ id }) => id) ?? []),
        )
        for (const { person, role } of known.there) {
          if (role === null || listed.has(person)) continue
          const identity = yield* elsewhere.identity(person),
            has = identity === null ? null : roleFrom(yield* shares(base), identity, { sharePublicly: false })
          if (identity === null || has === null) yield* leave(base, person)
          else yield* note(base, person, identity.person.name, has)
        }
      })

      return Crowd.of({
        shares,
        enter: Effect.fnUntraced(function* (base, identity) {
          const { id, name } = identity.person
          const rows = yield* db.all(
            `SELECT s.principal, s.role, c.name, c.role AS known FROM bases b JOIN shares s ON s.base = b.id
             LEFT JOIN crowd c ON c.base = b.id AND c.person = $2 WHERE b.id = $1 AND b.deleted IS NULL`,
            [base, id],
          )
          const has = roleFrom(sharesIn(rows), identity, { sharePublicly: false }) ?? undefined
          // An agent has less than its person, so it says nothing about them.
          if (has === undefined || 'agent' in identity) return has
          meet(base, identity, yield* Clock.currentTimeMillis)
          const [row] = rows as readonly { readonly name?: unknown; readonly known?: unknown }[]
          if (row?.name !== name || row.known !== has) yield* note(base, id, name, has)
          return has
        }),
        enterAll: Effect.fnUntraced(function* (base, identities) {
          const isThere = yield* db.one('SELECT 1 FROM bases WHERE id = $1 AND deleted IS NULL', [base]),
            all = isThere === undefined ? [] : yield* shares(base),
            now = yield* Clock.currentTimeMillis
          return identities.map((identity) => {
            const has = roleFrom(all, identity, { sharePublicly: false }) ?? undefined
            if (has !== undefined && !('agent' in identity)) meet(base, identity, now)
            return has
          })
        }),
        rolesOf: (base, people) =>
          Effect.map(
            db.all(
              `SELECT c.person, c.role FROM crowd c JOIN bases b ON b.id = c.base
               WHERE c.base = $1 AND c.person = ANY($2) AND c.role IS NOT NULL AND b.deleted IS NULL`,
              [base, [...people]],
            ),
            (rows) => new Map(rows.map((row) => [String(row.person), roleIn(row.role)])),
          ),
        people: (base) =>
          Effect.map(
            db.all('SELECT person, name, role FROM crowd WHERE base = $1 ORDER BY name, person', [base]),
            knownIn,
          ),
        mayBePublic: (base) =>
          Effect.map(db.one('SELECT publicly FROM bases WHERE id = $1', [base]), (row) => row?.publicly === true),
        isFresh: Effect.fnUntraced(function* (base) {
          return isHeard(base, yield* about(base), yield* Clock.currentTimeMillis)
        }),
        load: Effect.fn('Crowd.load')(
          function* (base) {
            const known = yield* about(base),
              { organization } = known,
              now = yield* Clock.currentTimeMillis
            if (isHeard(base, known, now)) return yield* sort(base, known)
            const old = known.shares.map(({ principal }) => principal).filter((one) => !isNew(behind.get(one)?.at, now))
            for (let at = 0; at < old.length; at += 200)
              for (const { principal, people, more } of yield* elsewhere.call('members', {
                principals: old.slice(at, at + 200),
              }))
                behind.set(principal, { at: now, more, people: people.map(({ id, name }) => ({ id, name })) })
            if (organization !== null) {
              const { sharePublicly } = yield* elsewhere.rules(organization)
              yield* db.run('UPDATE bases SET publicly = $1 WHERE id = $2 AND publicly <> $1', [sharePublicly, base])
              ruled.set(base, now)
            }
            yield* sort(base, yield* about(base))
            yield* askForTheRest(base)
          },
          Effect.catchTag('AccessUnreachable', () => Effect.void),
        ),
      })
    }),
  )
}
const sharesIn = (rows: readonly object[]): Share[] => shareRows(rows) as Share[]
const isNew = (at: number | undefined, now: number): boolean => at !== undefined && now - at < fresh
/** People as records name them, from rows of the crowd. */
export const knownIn = (rows: unknown): readonly KnownPerson[] =>
  knownRows(rows ?? []).map(({ person, name, role }) => ({
    id: person,
    name,
    ...(role === null ? { gone: true } : {}),
  }))
