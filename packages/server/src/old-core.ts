/**
 * Only while the rest of the server moves: the services of the core with the methods that code with promises knows. A
 * refusal is a value there, and a transaction is handed on as `sql`. Nothing new is written against this.
 */
import { AccessError } from '@agent-access/client'
import { AccessRefused, AccessUnreachable, type People } from '@agent-access/client/effect'
import type { Sql, Transaction } from '@agent-kit/database'
import { Database } from '@agent-kit/database/effect'
import { aboutContent, cleanName, type Done, isRefusal, type Refusal, refuse } from '@agent-tables/engine'
import { Cause, Effect, Exit, type ManagedRuntime, Result } from 'effect'
import type { Bases as OldBases } from './bases.ts'
import type { Crowd as OldCrowd } from './crowd.ts'
import { type Fails, isRefused, orRefuse } from './data/refusals.ts'
import type { Files as OldFiles } from './files.ts'
import { type FileLimits, usualLimits } from './rules/files.ts'
import { Bases } from './services/bases.ts'
import { Catalog } from './services/catalog.ts'
import { Changes } from './services/changes.ts'
import { Crowd } from './services/crowd.ts'
import { Files } from './services/files.ts'
import { Turns } from './services/turns.ts'
import type { Turns as OldTurns } from './turns.ts'

export type Core = Bases | Catalog | Changes | Crowd | Files | Turns | Database | People
/** Work of a caller with promises that failed as it always did. */
class Thrown {
  readonly error: unknown
  constructor(error: unknown) {
    this.error = error
  }
}
const isTransaction = (sql: unknown): sql is Transaction =>
  typeof sql === 'object' && sql !== null && 'lock' in sql && 'all' in sql

/** Runs effects for code with promises: a refusal comes back as a value, all else is thrown. */
export const runner =
  <R>(runtime: ManagedRuntime.ManagedRuntime<R, never>) =>
  async <A>(work: Effect.Effect<A, unknown, R>, sql?: Sql): Promise<A | Refusal> => {
    const inside: Effect.Effect<A, unknown, R | Database> = isTransaction(sql)
      ? Effect.flatMap(Database, (db) => db.join(sql, work))
      : work
    const exit = await runtime.runPromiseExit(inside as unknown as Effect.Effect<A, unknown, R>)
    if (Exit.isSuccess(exit)) return exit.value
    const error = Cause.squash(exit.cause)
    if (error instanceof Thrown) throw error.error
    if (error instanceof AccessRefused) throw new AccessError(error.code, error.message)
    if (error instanceof AccessUnreachable) throw new AccessError('upstream', error.message)
    if (isRefused(error as Fails)) {
      const { code, message } = error as { readonly code: Refusal['refused']; readonly message: string }
      return refuse(code, message)
    }
    // A runtime that has ended says so with a text.
    throw error instanceof Error ? error : new Error(String(error))
  }
/** What code with promises does, with what it throws kept as it is. */
const from = <A>(work: () => Promise<A> | A): Effect.Effect<A> =>
  Effect.flatMap(
    Effect.exit(Effect.tryPromise({ try: async () => work(), catch: (error) => new Thrown(error) })),
    (exit) => (Exit.isSuccess(exit) ? Effect.succeed(exit.value) : Effect.die(Cause.squash(exit.cause))),
  )

export function oldCore<R extends Core>(
  runtime: ManagedRuntime.ManagedRuntime<R, never>,
  limits: FileLimits = usualLimits,
) {
  const run = runner<Core>(runtime as unknown as ManagedRuntime.ManagedRuntime<Core, never>),
    ask = <I extends Core, S, A>(
      service: Effect.Effect<S, never, I>,
      work: (one: S) => Effect.Effect<A, unknown>,
      sql?: Sql,
    ) => run(Effect.flatMap(service, work) as Effect.Effect<A, unknown, Core>, sql)
  /** The work gets the transaction that the fiber is in. */
  const withSql = <A>(work: (sql: Transaction) => Promise<A> | A) =>
    Effect.flatMap(Database, (db) =>
      Effect.flatMap(
        db.withPromises(async (sql) => {
          try {
            return Result.succeed(await work(sql))
          } catch (error) {
            return Result.fail(new Thrown(error))
          }
        }),
        (done) => (Result.isSuccess(done) ? Effect.succeed(done.success) : Effect.die(done.failure)),
      ),
    ) as Effect.Effect<A>

  type A<K extends keyof OldBases> = OldBases[K] extends (...given: infer Args) => unknown ? Args : never
  const bases = {
    listen: (listener: A<'listen'>[0]) =>
      void ask(Changes, (changes) =>
        Effect.sync(() => changes.listen((base, happened) => from(() => listener(base, happened)))),
      ),
    watch: (watcher: A<'watch'>[0]) =>
      void ask(Changes, (changes) =>
        Effect.sync(() =>
          changes.watch((...[base, change, before, after]) =>
            Effect.map(
              withSql((sql) => watcher(sql, base, change, before, after)),
              (then) => (then === undefined ? undefined : Effect.asVoid(from(then))),
            ),
          ),
        ),
      ),
    between: (base: string, work: () => Promise<unknown>) => ask(Turns, (turns) => turns.take(base, from(work))),
    alone: (base: string, work: A<'alone'>[1]) =>
      ask(Changes, (changes) =>
        changes.alone(base, ({ write }) =>
          withSql((sql) =>
            work({
              sql,
              write: (author, said, make) =>
                run(
                  write(
                    author,
                    said,
                    (held) =>
                      Effect.flatMap(
                        withSql((own) => make(held, own)),
                        (made) => orRefuse(made),
                      ) as Effect.Effect<Done, Fails>,
                  ),
                  sql,
                ),
            }),
          ),
        ),
      ),
    write: (author: A<'write'>[0], base: string, said: A<'write'>[2], make: A<'write'>[3]) =>
      bases.alone(base, ({ write }) => write(author, said, make)),
    rolesOf: (base: string, people: readonly string[], sql?: Sql) =>
      ask(Bases, (one) => one.rolesOf(base, people), sql),
    seen: (base: string, people: readonly string[], sql?: Sql) => ask(Bases, (one) => one.seen(base, people), sql),
    access: (...[actor, base, needs, sql]: A<'access'>) => ask(Bases, (one) => one.access(actor, base, needs), sql),
    mayPublish: (...[actor, base, sql]: A<'mayPublish'>) => ask(Bases, (one) => one.mayPublish(actor, base), sql),
    mayBePublic: (base: string, sql?: Sql) => ask(Bases, (one) => one.mayBePublic(base), sql),
    open: (...[actor, base, needs, sql]: A<'open'>) => ask(Bases, (one) => one.open(actor, base, needs), sql),
    openAll: (...[actor, base, needs, what, sql]: A<'openAll'>) =>
      ask(Bases, (one) => one.openAll(actor, base, needs, what), sql),
    list: (actor: A<'list'>[0]) => ask(Bases, (one) => one.list(actor)),
    deleted: (actor: A<'deleted'>[0], sql?: Sql) => ask(Bases, (one) => one.deleted(actor), sql),
    organization: (base: string, sql?: Sql) => ask(Bases, (one) => one.organization(base), sql),
    title: (base: string) => ask(Bases, (one) => one.title(base)),
    about: (base: string) => ask(Bases, (one) => one.about(base)),
    people: (base: string) => ask(Bases, (one) => one.people(base)),
    shares: (base: string) => ask(Bases, (one) => one.shares(base)),
    whole: (base: string, sql?: Sql) => ask(Bases, (one) => one.whole(base), sql),
    wholeOpen: (base: string, sql?: Sql) => ask(Bases, (one) => one.wholeOpen(base), sql),
    missed: (...[actor, base, revision]: A<'missed'>) => ask(Bases, (one) => one.missed(actor, base, revision)),
    history: (...[actor, base, before, limit]: A<'history'>) =>
      ask(Bases, (one) => one.history(actor, base, before, limit)),
    recordHistory: (...[actor, base, asked]: A<'recordHistory'>) =>
      ask(Bases, (one) => one.recordHistory(actor, base, asked)),
    readFile: async (...[actor, base, id]: A<'readFile'>) => {
      const kept = await ask(Bases, (one) => one.readFile(actor, base, id))
      return isRefusal(kept) ? kept : { ...kept, content: () => files.content(kept) }
    },
    create: (actor: A<'create'>[0], title: string, { also, ...more }: NonNullable<A<'create'>[2]> = {}) =>
      ask(Catalog, (one) =>
        one.create(actor, title, {
          ...more,
          ...(also === undefined ? {} : { also: (id) => withSql((sql) => also(sql, id)) }),
        }),
      ),
    createFrom: (...[actor, file, more]: A<'createFrom'>) => ask(Catalog, (one) => one.createFrom(actor, file, more)),
    duplicate: (...[actor, base, title]: A<'duplicate'>) => ask(Catalog, (one) => one.duplicate(actor, base, title)),
    rename: (...[actor, base, title]: A<'rename'>) => ask(Catalog, (one) => one.rename(actor, base, title)),
    delete: (...[actor, base]: A<'delete'>) => ask(Catalog, (one) => one.remove(actor, base)),
    bringBack: (...[actor, base]: A<'bringBack'>) => ask(Catalog, (one) => one.bringBack(actor, base)),
    share: (...[base, share, check]: A<'share'>) =>
      ask(Catalog, (one) =>
        one.share(base, share, (shares) => {
          check(shares)
          return Result.void
        }),
      ),
    unshare: (...[base, principal, check]: A<'unshare'>) =>
      ask(Catalog, (one) =>
        one.unshare(base, principal, (shares) => {
          check(shares)
          return Result.void
        }),
      ),
    addFile: (...[actor, base, name, content]: A<'addFile'>) =>
      ask(Catalog, (one) => one.addFile(actor, base, name, content)),
    edit: (...[actor, base, sent]: A<'edit'>) => ask(Changes, (one) => one.edit(actor, base, sent)),
    outcome: (...[actor, base, intent]: A<'outcome'>) => ask(Changes, (one) => one.outcome(actor, base, intent)),
    undo: (...[actor, base, sent]: A<'undo'>) => ask(Changes, (one) => one.undo(actor, base, sent)),
    trash: (...[actor, base, after, limit]: A<'trash'>) => ask(Changes, (one) => one.trash(actor, base, after, limit)),
    bringBackFromTrash: (...[actor, base, sent]: A<'bringBackFromTrash'>) =>
      ask(Changes, (one) => one.bringBackFromTrash(actor, base, sent)),
    restore: (...[actor, base, revision, changeId]: A<'restore'>) =>
      ask(Changes, (one) => one.restore(actor, base, revision, changeId)),
  }
  const crowd = {
    enter: (...[base, identity, sql]: Parameters<OldCrowd['enter']>) =>
      ask(Crowd, (one) => one.enter(base, identity), sql),
    enterAll: (...[base, identities]: Parameters<OldCrowd['enterAll']>) =>
      ask(Crowd, (one) => one.enterAll(base, identities)),
    rolesOf: (base: string, people: readonly string[], sql?: Sql) =>
      ask(Crowd, (one) => one.rolesOf(base, people), sql),
    isFresh: (base: string) => ask(Crowd, (one) => one.isFresh(base)),
    load: (base: string) => ask(Crowd, (one) => one.load(base)),
    shares: (base: string, sql?: Sql) => ask(Crowd, (one) => one.shares(base), sql),
    people: (base: string, sql?: Sql) => ask(Crowd, (one) => one.people(base), sql),
    mayBePublic: (base: string, sql?: Sql) => ask(Crowd, (one) => one.mayBePublic(base), sql),
  }
  const files = {
    limits,
    about: (givenName: string, content: Uint8Array) => {
      const name = cleanName(givenName)
      return { name, ...aboutContent(content, name) }
    },
    add: (...[base, person, name, content, also]: Parameters<OldFiles['add']>) =>
      ask(Files, (one) =>
        one.add(
          base,
          person,
          name,
          content,
          also && {
            refuses: Effect.flatMap(
              withSql((sql) => also.refuses(sql)),
              (no) => (no === undefined ? Effect.void : Effect.asVoid(orRefuse(no))),
            ),
            note: (id) => withSql((sql) => also.note(sql, id)),
          },
        ),
      ),
    tidy: () => ask(Files, (one) => one.tidy),
    find: (base: string, id: string) => ask(Files, (one) => one.find(base, id)),
    content: (kept: Parameters<OldFiles['content']>[0]) =>
      ask(Files, (one) => one.content(kept)) as Promise<Uint8Array<ArrayBuffer>>,
    allow: (...[sql, base, puts]: Parameters<OldFiles['allow']>) => ask(Files, (one) => one.allow(base, puts), sql),
    hasRoom: (...[sql, to, tree]: Parameters<OldFiles['hasRoom']>) => ask(Files, (one) => one.hasRoom(to, tree), sql),
    share: (...[sql, base, to, tree]: Parameters<OldFiles['share']>) =>
      ask(Files, (one) => one.share(base, to, tree), sql),
  }
  const turns = {
    take: (base: string, work: () => Promise<unknown>) => ask(Turns, (one) => one.take(base, from(work))),
    save: (base: string, work: (sql: Transaction) => Promise<unknown>) =>
      ask(Turns, (one) => one.save(base, withSql(work))),
    transaction: (base: string, work: (sql: Transaction) => Promise<unknown>) =>
      ask(Turns, (one) => one.transaction(base, withSql(work))),
  }
  return {
    bases: bases as unknown as OldBases,
    crowd: crowd as unknown as OldCrowd,
    files: files as unknown as OldFiles,
    turns: turns as unknown as OldTurns,
  }
}
