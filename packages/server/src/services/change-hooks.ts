import { randomBytes } from 'node:crypto'
import { Database, type DatabaseError } from '@agent-kit/database/effect'
import { atLeast, type Base, type Change, find, reportKinds, reportOf } from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { Context, Effect, Layer } from 'effect'
import { type Fails, orRefuse, refuse } from '../data/refusals.ts'
import { fromJson } from '../data/stored.ts'
import { momentOf } from '../rules/moments.ts'
import type { Actor } from '../rules/people.ts'
import { type Answer, notAllowed, signatureOf } from '../rules/sending.ts'
import { newId } from '../rules/tokens.ts'
import { type HookInput, wanted } from '../rules/work.ts'
import { Bases } from './bases.ts'
import { Crowd } from './crowd.ts'
import { Going } from './going.ts'
import { Post } from './post.ts'
import { Time } from './time.ts'
import { Turns } from './turns.ts'

/** How long to wait before each new try: a report gets about a day. Then the hook stops. */
const waits = [10_000, 60_000, 10 * 60_000, 60 * 60_000, 6 * 60 * 60_000, 16 * 60 * 60_000]
const mostHooks = 10,
  mostWaiting = 1_000,
  atOnce = 16
const wantedIn = stored(wanted)
/** One hook, without its secret, and with only the host of its address, as its path can be a secret too. */
export interface ListedHook {
  readonly hook: string
  readonly host: string
  readonly table?: string
  readonly kinds: (typeof wanted.Type)['kinds']
  readonly addedBy: string
  readonly created: string
  /** Reports that are still to go. */
  readonly waiting: number
  readonly problem?: string
  readonly again?: string
  /** Why it stopped. It gets nothing more until it is added again. */
  readonly stopped?: string
}

/**
 * Tells other programs what changed in a base. Each report is signed and tried again like what workflows send. One
 * hook gets its reports one after another in the order of the changes, so one that fails holds up those after it.
 */
export class ChangeHooks extends Context.Service<
  ChangeHooks,
  {
    /**
     * In a turn with the base. The caller has checked that all of it is open to the actor. The secret is shown this
     * once.
     */
    readonly add: (
      actor: Actor,
      id: string,
      base: Base,
      asked: HookInput,
    ) => Effect.Effect<{ readonly hook: string; readonly secret: string }, Fails>
    readonly remove: (base: string, hook: string) => Effect.Effect<void, Fails>
    readonly list: (id: string, base: Base) => Effect.Effect<readonly ListedHook[], DatabaseError>
    /**
     * Notes a change for every hook that wants to hear of it, in the turn that made it. Says whether there is
     * something to send.
     */
    readonly note: (id: string, change: Change, before: Base, after: Base) => Effect.Effect<boolean, DatabaseError>
    readonly next: Effect.Effect<number | undefined, DatabaseError>
    /** Sends the first report of each hook, if it is due. `settled` follows each one that was sent or has failed. */
    readonly start: (settled: Effect.Effect<void>) => Effect.Effect<void, DatabaseError>
  }
>()('tables/ChangeHooks') {
  static readonly layer = Layer.effect(
    ChangeHooks,
    Effect.gen(function* () {
      const db = yield* Database,
        bases = yield* Bases,
        crowd = yield* Crowd,
        going = yield* Going,
        post = yield* Post,
        time = yield* Time,
        turns = yield* Turns,
        // The hooks that a report is on its way to.
        sending = new Set<string>()

      const rowsOf = (base: string) =>
        db.all(
          `SELECT h.*, (SELECT count(*) FROM reports WHERE hook = h.id) AS waiting FROM change_hooks h WHERE base = $1
           ORDER BY nr`,
          [base],
        )
      const stopHook = Effect.fnUntraced(function* (hook: string, why: string) {
        yield* db.run('UPDATE change_hooks SET stopped = $1 WHERE id = $2', [why, hook])
        yield* db.run('DELETE FROM reports WHERE hook = $1', [hook])
      })
      /**
       * Whether somebody may have the changes of a base sent to a program. The reports hold every field and record, so
       * somebody who sees only a part of the base gets none.
       */
      const mayHear = Effect.fnUntraced(function* (base: string, person: string) {
        yield* crowd.load(base)
        const seen = (yield* bases.seen(base, [person])).get(person)
        return seen !== undefined && atLeast(seen.role, 'editor') && !seen.limited
      })

      const send = (row: Readonly<Record<string, unknown>>, settled: Effect.Effect<void>) => {
        const [id, hook, body, tries] = [String(row.id), String(row.hook), String(row.body), Number(row.tries)]
        const reach = Effect.gen(function* () {
          const may = yield* mayHear(String(row.base), String(row.person)),
            at = String(Math.floor((yield* time.now) / 1_000))
          return !may
            ? { problem: 'Whoever added this may no longer have the changes of this base', status: 410 }
            : yield* post.send({
                method: 'POST',
                url: String(row.address),
                headers: {
                  'Content-Type': 'application/json',
                  'webhook-id': id,
                  'webhook-timestamp': at,
                  'webhook-signature': signatureOf(String(row.secret), id, at, body),
                },
                body,
              })
        })
        const note = Effect.fnUntraced(function* (answer: Answer | undefined) {
          // What arrived is noted also while the server stops, or it would be sent again. All else waits as it was.
          if (answer === undefined || (answer.problem !== undefined && (yield* post.isStopping))) return
          const { problem, status } = answer,
            wait = waits[tries]
          if (problem === undefined) yield* db.run('DELETE FROM reports WHERE id = $1', [id])
          // 410 is how a receiver says that it wants no more.
          else if (wait === undefined || status === 410)
            yield* turns.save(
              String(row.base),
              stopHook(hook, wait === undefined ? `${problem}, ${tries + 1} times in a row` : problem),
            )
          else
            yield* db.run('UPDATE reports SET tries = $1, next = $2, problem = $3 WHERE id = $4', [
              ...[tries + 1, (yield* time.now) + wait, problem, id],
            ])
          sending.delete(hook)
          yield* settled
        })
        // Nothing comes between the answer and its note.
        return Effect.uninterruptibleMask((restore) => Effect.flatMap(restore(reach), note)).pipe(
          Effect.ignoreCause({ log: 'Error', message: `Report ${id} could not be noted:` }),
        )
      }

      return ChangeHooks.of({
        add: Effect.fnUntraced(function* (actor, id, base, asked) {
          const { host, username, password } = new URL(asked.address),
            table = asked.table === undefined ? undefined : yield* orRefuse(find('table', base.tables, asked.table))
          if (!post.sendTo.includes(host)) return yield* refuse('invalid', notAllowed(host))
          if (username !== '' || password !== '')
            return yield* refuse('invalid', 'Leave the password out of the address')
          if ((yield* rowsOf(id)).length >= mostHooks)
            return yield* refuse('too_large', `A base has at most ${mostHooks} of these`)
          const hook = newId('l_'),
            secret = `whsec_${randomBytes(32).toString('base64')}`,
            about = {
              ...(table === undefined ? {} : { table: table.id }),
              kinds: [...new Set(asked.kinds ?? reportKinds)],
            }
          yield* db.run('INSERT INTO change_hooks VALUES ($1, $2, $3, $4, $5, $6, $7, NULL)', [
            ...[hook, id, asked.address, JSON.stringify(about), secret, actor.person.id],
            momentOf(yield* time.now),
          ])
          return { hook, secret }
        }),
        remove: Effect.fnUntraced(function* (base, hook): Effect.fn.Return<void, Fails> {
          if ((yield* db.run('DELETE FROM change_hooks WHERE base = $1 AND id = $2', [base, hook])) === 0)
            return yield* refuse('not_there', `There is no ${hook} in this base`)
        }),
        list: Effect.fnUntraced(function* (id, base) {
          const rows = yield* rowsOf(id),
            firsts = yield* db.all(
              'SELECT DISTINCT ON (hook) hook, problem, next FROM reports WHERE hook = ANY($1) ORDER BY hook, turn',
              [rows.map((row) => String(row.id))],
            ),
            firstOf = new Map(firsts.map((first) => [String(first.hook), first]))
          return rows.map((row) => {
            const { table, kinds } = wantedIn(fromJson(String(row.wanted))),
              first = firstOf.get(String(row.id))
            return {
              hook: String(row.id),
              host: new URL(String(row.address)).host,
              ...(table === undefined ? {} : { table: base.tables[table]?.name ?? 'a deleted table' }),
              kinds,
              addedBy: base.people?.[String(row.person)]?.name ?? 'Unknown person',
              created: String(row.created),
              waiting: Number(row.waiting),
              ...(typeof first?.problem === 'string'
                ? { problem: first.problem, again: momentOf(Number(first.next)) }
                : {}),
              ...(row.stopped === null ? {} : { stopped: String(row.stopped) }),
            }
          })
        }),
        note: Effect.fnUntraced(function* (
          id,
          { id: change, revision, at, by, byName, via, says, puts },
          before,
          after,
        ) {
          let isNoted = false
          for (const row of yield* rowsOf(id)) {
            if (row.stopped !== null) continue
            const hook = String(row.id),
              { changes, more } = reportOf(before, after, puts, wantedIn(fromJson(String(row.wanted))))
            if (changes.length === 0) continue
            if (Number(row.waiting) >= mostWaiting) {
              yield* stopHook(hook, `More than ${mostWaiting} reports were waiting`)
              continue
            }
            const body = { hook, base: id, change, revision, at, by: { id: by, name: byName }, via, says, changes }
            yield* db.run(
              `INSERT INTO reports SELECT $1, $2, coalesce(max(turn), 0) + 1, $3, 0, $4, NULL FROM reports WHERE hook = $2`,
              [newId('p_'), hook, JSON.stringify({ ...body, ...(more === 0 ? {} : { more }) }), yield* time.now],
            )
            isNoted = true
          }
          return isNoted
        }),
        next: Effect.gen(function* () {
          const row = yield* db.one(
            `SELECT min(next) AS next FROM reports r WHERE next > $1
             AND turn = (SELECT min(turn) FROM reports WHERE hook = r.hook)`,
            [yield* time.now],
          )
          return typeof row?.next === 'number' ? row.next : undefined
        }),
        start: Effect.fnUntraced(function* (settled) {
          // One that arrives while we read is still among what we read.
          const before = new Set(sending)
          const due = yield* db.all(
            `SELECT r.*, h.base, h.address, h.secret, h.person FROM reports r
             JOIN change_hooks h ON h.id = r.hook JOIN bases b ON b.id = h.base
             WHERE r.next <= $1 AND b.deleted IS NULL AND r.turn = (SELECT min(turn) FROM reports WHERE hook = r.hook)
             ORDER BY r.next, h.nr`,
            [yield* time.now],
          )
          for (const row of due) {
            const hook = String(row.hook)
            if (sending.size >= atOnce || before.has(hook)) continue
            sending.add(hook)
            yield* going.start('A report', send(row, settled))
          }
        }),
      })
    }),
  )
}
