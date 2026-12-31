import { People } from '@agent-access/client/effect'
import { Database, type DatabaseError } from '@agent-kit/database/effect'
import { appRequest, apps, isEmailAddress, isRefusal, type Sending } from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { Context, Effect, Layer } from 'effect'
import type { Fails } from '../data/refusals.ts'
import { fromJson } from '../data/stored.ts'
import { momentOf } from '../rules/moments.ts'
import type { Answer } from '../rules/sending.ts'
import { newId } from '../rules/tokens.ts'
import { type Letter, type Posting, type Waiting, waiting } from '../rules/work.ts'
import { Bases } from './bases.ts'
import { Connections } from './connections.ts'
import { Crowd } from './crowd.ts'
import { Going } from './going.ts'
import { Mailer, noMail } from './mail.ts'
import { Post } from './post.ts'
import { Runs } from './runs.ts'
import { Time } from './time.ts'

/** How long to wait before each new try. */
const waits = [10_000, 60_000, 10 * 60_000, 60 * 60_000]
const mostWaiting = 1_000,
  atOnce = 32,
  atOnceForABase = 2,
  /** Emails of one base in a day. */
  mostMail = 500
const waitingIn = stored(waiting)
const lettersIn = (messages: readonly Sending[]): number => messages.filter((one) => 'subject' in one).length

/**
 * Sends what workflows have to say to other servers. What waits is in the database, so a restart loses
 * nothing. One that was on its way when the server stopped is sent again, with the same Idempotency-Key.
 */
export class Sends extends Context.Service<
  Sends,
  {
    /** Why these cannot be taken on, if they cannot. In a turn with the base, like what follows. */
    readonly tooMany: (base: string, messages: readonly Sending[]) => Effect.Effect<string | undefined, DatabaseError>
    readonly add: (
      base: string,
      workflow: string,
      run: string,
      messages: readonly Sending[],
    ) => Effect.Effect<void, DatabaseError>
    readonly drop: (run: string) => Effect.Effect<void, DatabaseError>
    /** When the next one is due that is not due yet. */
    readonly next: Effect.Effect<number | undefined, DatabaseError>
    /**
     * Starts what is due, a few at a time, so that one base or one slow host does not hold up the rest. `settled`
     * follows each one that was sent or has failed.
     */
    readonly start: (settled: Effect.Effect<void>) => Effect.Effect<void, DatabaseError>
    /** Reads text from a host that may be sent to, with the same care: no other host, no redirects and no waiting. */
    readonly read: (base: string, url: string) => Effect.Effect<string, Fails>
    /**
     * Headers with a key or password go only to the host they were given for, and nobody can read them again. In a
     * turn with the base.
     */
    readonly setSecret: (
      base: string,
      host: string,
      name: string,
      value: string | null,
    ) => Effect.Effect<void, DatabaseError>
    readonly secrets: (
      base: string,
    ) => Effect.Effect<readonly { readonly host: string; readonly name: string }[], DatabaseError>
  }
>()('tables/Sends') {
  static readonly layer = Layer.effect(
    Sends,
    Effect.gen(function* () {
      const db = yield* Database,
        bases = yield* Bases,
        crowd = yield* Crowd,
        people = yield* People,
        connections = yield* Connections,
        going = yield* Going,
        mailer = yield* Mailer,
        post = yield* Post,
        runs = yield* Runs,
        time = yield* Time,
        // Those that are on their way, with their base.
        sending = new Map<string, string>()

      const today = Effect.map(time.now, (now) => momentOf(now).slice(0, 10))
      const headersFor = Effect.fnUntraced(function* (
        base: string,
        host: string,
        given: Readonly<Record<string, string>>,
      ) {
        const headers = new Headers(given)
        for (const { name, value } of yield* db.all(
          'SELECT name, value FROM secret_headers WHERE base = $1 AND host = $2',
          [base, host],
        ))
          headers.set(String(name), String(value))
        return headers
      })
      /** Nothing for somebody who can no longer open the base. */
      const addressOf = Effect.fnUntraced(function* (base: string, person: string) {
        yield* crowd.load(base)
        const isHere = (yield* bases.rolesOf(base, [person])).has(person)
        return isHere ? (yield* people.identity(person))?.person.email : undefined
      })
      const mailTo = Effect.fnUntraced(function* (
        base: string,
        { to, subject, text }: Letter,
      ): Effect.fn.Return<Answer, Fails> {
        if (!mailer.canMail) return { problem: noMail }
        const address = 'person' in to ? yield* addressOf(base, to.person) : to.address
        if (address === '') return { problem: 'Nobody here has an email address. Write the address itself' }
        if (address === undefined) return { problem: 'This person can no longer open the base' }
        if (!isEmailAddress(address)) return { problem: `"${address.slice(0, 100)}" is not an email address` }
        return yield* mailer.send({ to: address, subject, text })
      })
      const postTo = Effect.fnUntraced(function* (
        base: string,
        id: string,
        { app, connection, fields }: Posting,
      ): Effect.fn.Return<Answer | undefined, Fails> {
        const found = yield* connections.find(base, connection),
          { title, wrong } = apps[app]
        if (found === undefined) return { problem: `There is no connection called ${connection} in this base` }
        if (found.app !== app)
          return { problem: `The connection ${connection} is for ${apps[found.app].title}, not ${title}` }
        const made = appRequest(app, found.kept, fields)
        if (isRefusal(made)) return { problem: made.message }
        const headers = { 'Content-Type': 'application/json', ...made.headers, 'Idempotency-Key': id }
        return yield* post.send({ method: 'POST', url: made.url, headers, body: JSON.stringify(made.body) }, wrong)
      })
      const deliver = Effect.fnUntraced(function* (
        base: string,
        id: string,
        what: Waiting,
      ): Effect.fn.Return<Answer | undefined, Fails> {
        if ('subject' in what) return yield* mailTo(base, what)
        if ('app' in what) return yield* postTo(base, id, what)
        const given = { ...what.headers, 'Idempotency-Key': id }
        return yield* post.send({ ...what, headers: yield* headersFor(base, new URL(what.url).host, given) })
      })

      /** Until it is noted, a send stays in the database, and is sent again after a restart. */
      const send = (row: Readonly<Record<string, unknown>>, settled: Effect.Effect<void>) => {
        const id = String(row.id),
          base = String(row.base),
          tries = Number(row.tries)
        const reach = Effect.gen(function* () {
          const isOn = (yield* bases.whole(base)).base.workflows[String(row.workflow)]?.on === true
          return isOn
            ? yield* deliver(base, id, waitingIn(fromJson(String(row.request))))
            : { problem: 'The workflow was turned off before this was sent' }
        })
        const note = Effect.fnUntraced(function* (answer: Answer | undefined) {
          // What arrived is noted also while the server stops, or it would be sent again. All else waits as it was.
          if (answer === undefined || (answer.problem !== undefined && (yield* post.isStopping))) return
          const { problem, tryAgain = false } = answer,
            wait = tryAgain ? waits[tries] : undefined,
            again = wait === undefined ? undefined : (yield* time.now) + wait
          yield* db.transaction(
            Effect.gen(function* () {
              if (again === undefined) yield* db.run('DELETE FROM sends WHERE id = $1', [id])
              else yield* db.run('UPDATE sends SET tries = $1, next = $2 WHERE id = $3', [tries + 1, again, id])
              yield* runs.sent(String(row.run), Number(row.step), problem, again)
            }),
          )
          sending.delete(id)
          yield* settled
        })
        // Nothing comes between the answer and its note.
        return Effect.uninterruptibleMask((restore) => Effect.flatMap(restore(reach), note)).pipe(
          Effect.ignoreCause({ log: 'Error', message: `Send ${id} could not be noted:` }),
        )
      }

      return Sends.of({
        tooMany: Effect.fnUntraced(function* (base, messages) {
          if (messages.length === 0) return undefined
          const row = yield* db.one('SELECT count(*) AS count FROM sends WHERE base = $1', [base]),
            waiting = Number(row?.count)
          if (waiting + messages.length > mostWaiting)
            return `A base has at most ${mostWaiting} messages waiting to be sent, and there are ${waiting}. Nothing was done`
          const letters = lettersIn(messages),
            day = yield* db.one('SELECT count FROM mail_days WHERE base = $1 AND day = $2', [base, yield* today]),
            sent = Number(day?.count ?? 0)
          return letters > 0 && sent + letters > mostMail
            ? `A base sends at most ${mostMail} emails a day, and today there were ${sent}. Nothing was done`
            : undefined
        }),
        add: Effect.fnUntraced(function* (base, workflow, run, messages) {
          const letters = lettersIn(messages)
          if (letters > 0) {
            const day = yield* today
            yield* db.run(
              `INSERT INTO mail_days VALUES ($1, $2, $3)
               ON CONFLICT (base, day) DO UPDATE SET count = mail_days.count + excluded.count`,
              [base, day, letters],
            )
            yield* db.run('DELETE FROM mail_days WHERE base = $1 AND day <> $2', [base, day])
          }
          for (const { step, ...message } of messages)
            yield* db.run('INSERT INTO sends VALUES ($1, $2, $3, $4, $5, $6, 0, $7)', [
              ...[newId('p_'), base, workflow, run, step, JSON.stringify(message), yield* time.now],
            ])
        }),
        drop: (run) => Effect.asVoid(db.run('DELETE FROM sends WHERE run = $1', [run])),
        next: Effect.gen(function* () {
          const row = yield* db.one('SELECT min(next) AS next FROM sends WHERE next > $1', [yield* time.now])
          return typeof row?.next === 'number' ? row.next : undefined
        }),
        start: Effect.fnUntraced(function* (settled) {
          const now = yield* time.now
          const due = yield* db.all(
            `SELECT s.base FROM sends s JOIN bases b ON b.id = s.base WHERE s.next <= $1 AND b.deleted IS NULL
             GROUP BY s.base ORDER BY random()`,
            [now],
          )
          for (const { base } of due) {
            // One that arrives while we read is still among what we read.
            const before = new Map(sending)
            const rows = yield* db.all(
              'SELECT * FROM sends WHERE base = $1 AND next <= $2 ORDER BY next, nr LIMIT $3',
              [String(base), now, atOnceForABase],
            )
            const own = [...before.values()].filter((one) => one === base).length,
              free = rows.filter(({ id }) => !before.has(String(id))).slice(0, atOnceForABase - own)
            for (const row of free) {
              if (sending.size >= atOnce) return
              sending.set(String(row.id), String(base))
              yield* going.start('A send', send(row, settled))
            }
          }
        }),
        read: Effect.fnUntraced(function* (base, url) {
          const headers = yield* headersFor(base, new URL(url).host, {
            Accept: 'text/csv, text/plain;q=0.9, */*;q=0.1',
          })
          return yield* post.read(url, headers)
        }),
        setSecret: Effect.fnUntraced(function* (base, host, name, value) {
          // One name, however it is written.
          yield* db.run(
            'DELETE FROM secret_headers WHERE base = $1 AND host = $2 AND lower(name) = lower($3::text COLLATE "C")',
            [base, host, name],
          )
          if (value !== null)
            yield* db.run('INSERT INTO secret_headers VALUES ($1, $2, $3, $4)', [base, host, name, value])
        }),
        secrets: (base) =>
          Effect.map(
            db.all('SELECT host, name FROM secret_headers WHERE base = $1 ORDER BY host, name', [base]),
            (rows) => rows.map(({ host, name }) => ({ host: String(host), name: String(name) })),
          ),
      })
    }),
  )
}
