import { type AccessFailure, AccessRefused, type Share } from '@agent-access/client/effect'
import { Database } from '@agent-kit/database/effect'
import {
  type Base,
  baseFromFile,
  emptyBase,
  type HeldFile,
  type Json,
  type Role,
  withoutSources,
} from '@agent-tables/engine'
import { Context, Effect, Layer, type Result } from 'effect'
import { type Fails, isRefused, orRefuse, refuse } from '../data/refusals.ts'
import { moment } from '../rules/moments.ts'
import { type Actor, mayOnlyRead } from '../rules/people.ts'
import { newId } from '../rules/tokens.ts'
import { Bases, noBase } from './bases.ts'
import { Changes } from './changes.ts'
import { Crowd } from './crowd.ts'
import { Files } from './files.ts'
import { OpenBases } from './open-bases.ts'
import { Turns } from './turns.ts'

/** Where a new base belongs: in an organization, or where another base of this person is. */
export interface Place {
  readonly organization?: string | undefined
  readonly beside?: string | undefined
}
/** Says whether whoever asks may share, going by the shares as they are at that moment. */
type Check = (shares: readonly Share[]) => Result.Result<void, AccessFailure>

/** Making, naming, sharing and deleting bases: everything about one that is not in it. */
export class Catalog extends Context.Service<
  Catalog,
  {
    /** Gives the ID. `also` is part of the same transaction, and gets it too. */
    readonly create: (
      actor: Actor,
      title: string,
      more?: Place & {
        readonly start?: Base | undefined
        readonly also?: ((id: string) => Effect.Effect<void, Fails>) | undefined
      },
    ) => Effect.Effect<string, Fails>
    /** Makes a base from a file that some server exported. */
    readonly createFrom: (
      actor: Actor,
      file: unknown,
      more?: Place & { readonly title?: string | undefined },
    ) => Effect.Effect<string, Fails>
    /** A copy starts quiet: its forms are closed, its workflows are off, nothing fills it and nobody has commented. */
    readonly duplicate: (actor: Actor, base: string, title: string) => Effect.Effect<string, Fails>
    readonly rename: (actor: Actor, base: string, title: string) => Effect.Effect<void, Fails>
    readonly remove: (actor: Actor, base: string) => Effect.Effect<void, Fails>
    readonly bringBack: (actor: Actor, base: string) => Effect.Effect<void, Fails>
    readonly share: (base: string, share: Share, check: Check) => Effect.Effect<void, Fails>
    readonly unshare: (base: string, principal: Share['principal'], check: Check) => Effect.Effect<void, Fails>
    /** Keeps a file for this base. A change can then put it in a comment or, if an editor makes it, in a record. */
    readonly addFile: (actor: Actor, base: string, name: string, content: Uint8Array) => Effect.Effect<HeldFile, Fails>
  }
>()('tables/Catalog') {
  static readonly layer = Layer.effect(
    Catalog,
    Effect.gen(function* () {
      const db = yield* Database,
        bases = yield* Bases,
        changes = yield* Changes,
        crowd = yield* Crowd,
        files = yield* Files,
        kept = yield* OpenBases,
        turns = yield* Turns

      /** Where a new base goes: what they asked for, or their only organization, or nowhere but to them. */
      const home = Effect.fnUntraced(function* (
        { identity }: Actor,
        { organization: asked, beside }: Place,
      ): Effect.fn.Return<string | null, Fails> {
        const { organizations } = identity,
          [first] = organizations
        if (beside !== undefined) {
          const there = yield* bases.organization(beside)
          return organizations.some(({ id }) => id === there) ? there : (first?.id ?? null)
        }
        if (asked === undefined && organizations.length > 1)
          return yield* refuse(
            'invalid',
            `Say for which organization: ${organizations.map(({ id, name }) => `${id} (${name})`).join(', ')}`,
          )
        if (asked === undefined) return first?.id ?? null
        return organizations.some(({ id }) => id === asked)
          ? asked
          : yield* refuse('not_allowed', 'You are not in that organization')
      })
      const create = Effect.fn('Catalog.create')(function* (
        actor: Actor,
        title: string,
        {
          start = emptyBase,
          also,
          ...place
        }: Place & {
          readonly start?: Base | undefined
          readonly also?: ((id: string) => Effect.Effect<void, Fails>) | undefined
        } = {},
      ): Effect.fn.Return<string, Fails> {
        if (!actor.mayEdit) return yield* refuse('not_allowed', mayOnlyRead)
        const organization = yield* home(actor, place),
          id = newId('a_'),
          now = yield* moment
        yield* db.transaction(
          Effect.gen(function* () {
            yield* db.run(
              'INSERT INTO bases (id, organization, title, revision, created, updated) VALUES ($1, $2, $3, 0, $4, $4)',
              [id, organization, title, now],
            )
            yield* kept.snapshotIfTime(id, { base: start, revision: 0 })
            // As part of the organization, so that a base stays with it when this person leaves.
            const owner =
              organization === null ? `person:${actor.person.id}` : `member:${organization}:${actor.person.id}`
            yield* db.run("INSERT INTO shares VALUES ($1, $2, 'owner')", [id, owner])
            if (also !== undefined) yield* also(id)
          }),
        )
        return id
      })
      /** Changes something about a base that is not in it, and tells everybody. */
      const change = (
        base: string,
        kind: 'renamed' | 'shared' | 'deleted',
        work: Effect.Effect<unknown, Fails>,
      ): Effect.Effect<void, Fails> =>
        turns.take(
          base,
          Effect.gen(function* () {
            yield* turns.transaction(base, work)
            if (kind === 'deleted') kept.close(base)
            yield* changes.tell(base, { kind })
          }),
        )
      /** A refusal takes back all of a transaction, and that this person was here has to stay known. */
      const askedBy = (actor: Actor, base: string, work: Effect.Effect<void, Fails>) =>
        Effect.tapError(work, (error) =>
          isRefused(error) ? Effect.asVoid(crowd.enter(base, actor.identity)) : Effect.void,
        )
      const keepingAnOwner = (base: string, check: Check, work: Effect.Effect<unknown, Fails>) =>
        change(
          base,
          'shared',
          Effect.gen(function* () {
            yield* Effect.fromResult(check(yield* bases.shares(base)))
            yield* work
            const owners: readonly { readonly role: Role }[] = yield* bases.shares(base)
            if (!owners.some(({ role }) => role === 'owner'))
              return yield* new AccessRefused({
                code: 'conflict',
                message: 'Somebody has to own it. Make another person owner first.',
              })
          }),
        )

      return Catalog.of({
        create,
        createFrom: Effect.fn('Catalog.createFrom')(function* (actor, file, { title, ...place } = {}) {
          const { id, name } = actor.person,
            read = yield* orRefuse(baseFromFile(file, actor.shownAs === name ? id : actor.shownAs))
          return yield* create(actor, title ?? read.title, { ...place, start: read.base })
        }),
        duplicate: Effect.fn('Catalog.duplicate')(function* (actor, base, title) {
          const { base: from } = yield* bases.openAll(actor, base, 'viewer', 'you cannot copy it. Ask an owner')
          const start: Base = {
            ...from,
            comments: {},
            tables: withoutSources(from.tables),
            forms: Object.fromEntries(Object.entries(from.forms).map(([id, form]) => [id, { ...form, open: false }])),
            workflows: Object.fromEntries(
              Object.entries(from.workflows).map(([id, one]) => [id, { ...one, on: false }]),
            ),
          }
          return yield* create(actor, title, {
            ...{ beside: base, start },
            also: Effect.fnUntraced(function* (copy) {
              yield* files.share(base, copy, start as unknown as Json)
              // Its records can still name them.
              yield* db.run(
                'INSERT INTO crowd SELECT $1, person, name, NULL FROM crowd WHERE base = $2 AND person <> $3',
                [copy, base, actor.person.id],
              )
            }),
          })
        }),
        rename: (actor, base, title) =>
          askedBy(
            actor,
            base,
            change(
              base,
              'renamed',
              Effect.andThen(
                bases.openAll(actor, base, 'editor', 'you cannot rename it. Ask an owner'),
                db.run('UPDATE bases SET title = $1 WHERE id = $2', [title, base]),
              ),
            ),
          ),
        remove: (actor, base) =>
          askedBy(
            actor,
            base,
            change(
              base,
              'deleted',
              Effect.gen(function* () {
                yield* bases.access(actor, base, 'owner')
                const now = yield* moment
                yield* db.run('UPDATE bases SET deleted = $1 WHERE id = $2', [now, base])
              }),
            ),
          ),
        bringBack: (actor, base) =>
          change(
            base,
            'renamed',
            Effect.gen(function* (): Effect.gen.Return<void, Fails> {
              if (!(yield* bases.deleted(actor)).some(({ id }) => id === base)) return yield* noBase()
              yield* db.run('UPDATE bases SET deleted = NULL WHERE id = $1', [base])
            }),
          ),
        share: (base, { principal, role }, check) =>
          keepingAnOwner(
            base,
            check,
            db.run(
              'INSERT INTO shares VALUES ($1, $2, $3) ON CONFLICT (base, principal) DO UPDATE SET role = excluded.role',
              [base, principal, role],
            ),
          ),
        unshare: (base, principal, check) =>
          keepingAnOwner(
            base,
            check,
            db.run('DELETE FROM shares WHERE base = $1 AND principal = $2', [base, principal]),
          ),
        addFile: Effect.fn('Catalog.addFile')(function* (actor, base, name, content) {
          yield* bases.access(actor, base, 'commenter')
          return yield* files.add(base, actor.person.id, name, content)
        }),
      })
    }),
  )
}
