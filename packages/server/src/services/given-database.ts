/**
 * The database that a program hands in. What `openStore` gave is used directly. A program may also put something of
 * its own around it, or replace a function of it at any time, and then everything goes through what is there.
 */
import type { Database as PromiseDatabase, Transaction } from '@agent-kit/database'
import {
  ConstraintViolation,
  Database,
  type DatabaseError,
  type DatabaseService,
  DatabaseUnavailable,
  LockTimeout,
  QueryFailed,
  SerializationFailure,
  type TransactionOptions,
  UniqueViolation,
  type Value,
} from '@agent-kit/database/effect'
import { Cause, Context, Effect, Exit, Layer, Schema } from 'effect'

const needed = ['all', 'one', 'run', 'transaction', 'close'] as const
/** What Agent Tables asks of a database. */
export type GivenDatabase = Pick<PromiseDatabase, (typeof needed)[number]>

/** What was opened here, and the functions that it had then. */
const opened = new WeakMap<object, { readonly database: PromiseDatabase; readonly as: PromiseDatabase }>()
export function remember(database: PromiseDatabase): PromiseDatabase {
  opened.set(database, { database, as: { ...database } })
  return database
}
const isUntouched = (given: GivenDatabase): boolean =>
  needed.every((name) => given[name] === opened.get(given)?.as[name])

/** What is wrong with what a program handed in. */
export function problemWith(given: GivenDatabase | undefined): string | undefined {
  const missing = needed.filter((name) => typeof given?.[name] !== 'function')
  return missing.length === 0
    ? undefined
    : `The \`database\` for Agent Tables has no ${missing.join(', ')}. Give it what \`openStore\` gives, or an object with all of ${needed.join(', ')}.`
}

/** The connection is gone, or there was none. */
const lost =
  /^(08...|57P0[1235]|53300|ECONN\w+|EPIPE|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|Connection terminated|timeout exceeded when trying|The database was busy)/
const notSent = /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|53300|57P03|timeout exceeded)/
const wordIn = (error: unknown, name: string): string => {
  const word: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, name) : undefined
  return typeof word === 'string' ? word : ''
}
/** What the functions threw, for whoever began the transaction: a program may try some of them again by their code. */
const thrown = new WeakMap<object, unknown>()
/** As it is for a database that is used directly: these have a type, and anything else is a mistake. */
function problemOf(error: unknown): DatabaseError | undefined {
  const code = wordIn(error, 'code'),
    why = code || wordIn(error, 'message'),
    about = {
      constraint: wordIn(error, 'constraint') || wordIn(error, 'column') || 'unknown',
      table: wordIn(error, 'table') || 'unknown',
    }
  if (lost.test(why)) return new DatabaseUnavailable({ maybeSaved: !notSent.test(why), reason: code || 'lost' })
  if (code === '23505') return new UniqueViolation(about)
  if (/^23...$/.test(code)) return new ConstraintViolation({ kind: 'other', ...about })
  if (code === '55P03') return new LockTimeout()
  return code === '40001' || code === '40P01' ? new SerializationFailure() : undefined
}
class Thrown extends Schema.TaggedError<Thrown, { readonly brand: unique symbol }>()('Thrown', {
  error: Schema.Unknown,
}) {}
const asked = <A>(work: () => Promise<A>): Effect.Effect<A, DatabaseError> =>
  Effect.tryPromise({ try: work, catch: (error) => new Thrown({ error }) }).pipe(
    Effect.catchTag('Thrown', ({ error }) => {
      const problem = problemOf(error)
      if (problem === undefined) return Effect.die(error)
      thrown.set(problem, error)
      return Effect.fail(problem)
    }),
  )

type Later = Effect.Effect<void>
/** The transaction of the program's database that this code is in. */
const Within = Context.Reference<{ readonly sql: Transaction; readonly later: Later[] } | undefined>(
  'tables/given-database/Within',
  { defaultValue: () => undefined },
)
/** Each time that the program's `transaction` runs what it was given. */
interface Turn {
  readonly sql: Transaction
  readonly saved: () => void
  readonly failed: (error: unknown) => void
}
let parts = 0
const notAsked = new QueryFailed({
  code: '',
  message: 'Agent Tables does not ask this of a database that a program made.',
})
const reasonIn = (cause: Cause.Cause<unknown>): unknown => {
  const error: unknown = Cause.squash(cause)
  return typeof error === 'object' && error !== null ? (thrown.get(error) ?? error) : error
}

/** Everything through the functions of the program, as they are at that moment. */
function through(given: GivenDatabase): DatabaseService {
  const ask = <A>(work: (sql: Pick<Transaction, 'all' | 'one' | 'run'>) => Promise<A>) =>
    Effect.flatMap(Within, (within) => asked(() => work(within?.sql ?? given)))
  const inside = <A>(work: (sql: Transaction) => Promise<A>) =>
    Effect.flatMap(Within, (within) =>
      within === undefined ? Effect.die(new Error('Open a transaction first.')) : asked(() => work(within.sql)),
    )
  const lock = (name: string) => inside((sql) => sql.lock(name))
  /** A part of a transaction, which can be taken back alone. */
  const part = <A, E, R>(work: Effect.Effect<A, E, R>) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const name = `tables_part_${++parts}`,
          say = (text: string) => inside((sql) => sql.run(text))
        yield* say(`SAVEPOINT ${name}`)
        const exit = yield* Effect.exit(restore(work))
        yield* say(Exit.isSuccess(exit) ? `RELEASE SAVEPOINT ${name}` : `ROLLBACK TO SAVEPOINT ${name}`)
        return yield* exit
      }),
    )
  const whole = <A, E, R>(work: Effect.Effect<A, E, R>, { lock: name, as }: TransactionOptions) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        let next = Promise.withResolvers<Turn | undefined>(),
          done: { readonly exit: Exit.Exit<A, E>; readonly later: readonly Later[] } | undefined
        const over = Promise.try(() =>
          given.transaction<void>(
            (sql) => {
              const { promise, resolve: saved, reject: failed } = Promise.withResolvers<void>()
              next.resolve({ sql, saved, failed })
              return promise
            },
            { ...(name !== undefined && { lock: name }), ...(as !== undefined && { as }) },
          ),
        ).finally(() => next.resolve(undefined))
        // How it ended is looked at below, and a rejection that nobody watches ends the program.
        over.catch(() => undefined)
        // More than once if the program tries it again.
        for (let turn = yield* asked(() => next.promise); turn !== undefined; ) {
          next = Promise.withResolvers()
          const later: Later[] = [],
            exit = yield* Effect.exit(restore(Effect.provideService(work, Within, { sql: turn.sql, later })))
          done = { exit, later }
          if (Exit.isSuccess(exit)) turn.saved()
          else turn.failed(reasonIn(exit.cause))
          turn = yield* asked(() => next.promise)
        }
        // It is over only once it is saved.
        if (done === undefined || Exit.isSuccess(done.exit)) yield* asked(() => over)
        if (done === undefined)
          return yield* Effect.die(new Error('`transaction` of the `database` has to run what it is given.'))
        if (Exit.isSuccess(done.exit))
          yield* Effect.forEach(done.later, (one) => one, { concurrency: 1, discard: true })
        return yield* done.exit
      }),
    )
  const transaction = <A, E, R>(work: Effect.Effect<A, E, R>, options: TransactionOptions = {}) =>
    Effect.flatMap(Within, (within) => {
      if (within === undefined) return whole(work, options)
      return part(options.lock === undefined ? work : Effect.andThen(lock(options.lock), work))
    })
  const all = <T extends object>(text: string, values?: readonly Value[]) => ask((sql) => sql.all<T>(text, values))
  const one = <T extends object>(text: string, values?: readonly Value[]) => ask((sql) => sql.one<T>(text, values))
  const unused = Effect.die(notAsked)
  return {
    ...{ all, one, lock },
    run: (text, values) => ask((sql) => sql.run(text, values)),
    query: <T extends object>(text: string, values?: readonly Value[]) =>
      Effect.map(all<T>(text, values), (rows) => ({ rows, count: rows.length })),
    rows: (schema) => {
      // Without the reason, which has in it what somebody wrote.
      const read = (row: unknown) =>
        Effect.catchTag(Schema.decodeUnknownEffect(schema)(row), 'SchemaError', () =>
          Effect.die(new QueryFailed({ code: '', message: 'A row does not have the shape that this expects.' })),
        )
      return {
        all: (text, values) =>
          Effect.flatMap(all(text, values), (rows) => Effect.forEach(rows, read, { concurrency: 1 })),
        one: (text, values) =>
          Effect.flatMap(one(text, values), (row) => (row === undefined ? Effect.undefined : read(row))),
      }
    },
    // Nothing here fails as the client of Effect does, which is all that the type leaves out.
    transaction: transaction as DatabaseService['transaction'],
    isInside: Effect.map(Within, (within) => within !== undefined),
    afterCommit: <R>(work: Effect.Effect<void, never, R>) =>
      Effect.contextWith((context: Context.Context<R>) => {
        const later = Effect.provideContext(work, context)
        return Effect.flatMap(Within, (within) =>
          within === undefined ? later : Effect.sync(() => void within.later.push(later)),
        )
      }),
    ...{ withPromises: () => unused, join: () => unused },
    copy: unused,
    promises: {
      all: (text, values) => given.all(text, values),
      one: (text, values) => given.one(text, values),
      run: (text, values) => given.run(text, values),
      query: <T extends object>(text: string, values?: readonly Value[]) =>
        given.all<T>(text, values).then((rows) => ({ rows, count: rows.length })),
      transaction: (work, options) => given.transaction(work, options),
      copy: () => Promise.reject(notAsked),
      close: () => given.close(),
    },
  }
}
/** Directly for as long as nobody has replaced anything. A transaction goes on in the way that it began. */
function either(given: GivenDatabase, direct: DatabaseService): DatabaseService {
  const own = through(given)
  const now = <A, E, R>(work: (db: DatabaseService) => Effect.Effect<A, E, R>) =>
    Effect.flatMap(Effect.all([own.isInside, direct.isInside], { concurrency: 1 }), ([isOwn, isDirect]) =>
      work(isDirect || (!isOwn && isUntouched(given)) ? direct : own),
    )
  return {
    ...direct,
    all: <T extends object>(text: string, values?: readonly Value[]) => now((db) => db.all<T>(text, values)),
    one: <T extends object>(text: string, values?: readonly Value[]) => now((db) => db.one<T>(text, values)),
    run: (text, values) => now((db) => db.run(text, values)),
    query: <T extends object>(text: string, values?: readonly Value[]) => now((db) => db.query<T>(text, values)),
    rows: (schema) => ({
      all: (text, values) => now((db) => db.rows(schema).all(text, values)),
      one: (text, values) => now((db) => db.rows(schema).one(text, values)),
    }),
    transaction: (work, options) => now((db) => db.transaction(work, options)),
    lock: (name) => now((db) => db.lock(name)),
    isInside: now((db) => db.isInside),
    afterCommit: (work) => now((db) => db.afterCommit(work)),
  }
}
export function layerOfGiven(given: GivenDatabase): Layer.Layer<Database> {
  const ours = opened.get(given)
  if (ours === undefined) return Layer.succeed(Database, through(given))
  return Layer.effect(
    Database,
    Effect.map(Database, (direct) => either(given, direct)),
  ).pipe(Layer.provide(Database.layerFrom(ours.database)))
}
