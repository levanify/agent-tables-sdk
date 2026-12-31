import { People } from '@agent-access/client/effect'
import {
  aiDue,
  aiOf,
  type Base,
  type Change,
  canWrite,
  cellText,
  type Field,
  find,
  hasOptions,
  idsFrom,
  inputsOf,
  isByAi,
  isRefusal,
  type Row,
  request,
  type Table,
  type Value,
  wallTime,
} from '@agent-tables/engine'
import { Cause, Context, Deferred, Effect, Exit, Layer, Result, Schema } from 'effect'
import { isNo, orNo, orNothing } from '../data/as-values.ts'
import { type Fails, orRefuse, refuse } from '../data/refusals.ts'
import { type Ai, type Answer, askFor, readAnswer } from '../rules/asks.ts'
import { momentOf } from '../rules/moments.ts'
import type { Actor } from '../rules/people.ts'
import { afterOthers, isQuiet } from '../rules/quiet.ts'
import { AiAsks, type Asker, type Waiting } from './ai-asks.ts'
import { type Alarm, makeAlarm } from './alarm.ts'
import { Bases } from './bases.ts'
import { Changes } from './changes.ts'
import { hold } from './credits.ts'
import { Crowd } from './crowd.ts'
import { Going } from './going.ts'
import { Rooms } from './live.ts'
import { Time } from './time.ts'
import { turnFor } from './turn-for.ts'

/** How long to wait before each new try. */
const waits = [10_000, 60_000, 10 * 60_000, 60 * 60_000]
const atOnce = 16,
  atOnceForABase = 4,
  mostWaiting = 20_000
/** So that AI starts when somebody is done typing, and once for several changes in a row. */
const quietFor = 3_000
const tellEvery = 1_000
const usualADay = 1_000

interface Place {
  readonly now: Base
  readonly table: Table
  readonly field: Field
  readonly row: Row
}
type OfField = {
  readonly table: string
  readonly field: string
  readonly waiting: readonly string[]
  /** Why some of those that wait have to wait longer. */
  readonly trouble?: string
  readonly problems: readonly { readonly record: string; readonly says: string }[]
}
export interface AiState {
  /** Whether this server has AI at all. */
  readonly isOn: boolean
  readonly usedToday: number
  readonly mostADay: number
  readonly fields: readonly OfField[]
}
interface FieldAsked {
  readonly table: string
  readonly field: string
}
export interface AiSettings {
  /** Without it, everything else works. */
  readonly ai?: Ai | undefined
  /** How many records AI may write for one base on one day. */
  readonly aDay?: number | undefined
  /** What one answer costs, where Agent Access counts credits. */
  readonly credits?: number | undefined
}
class AiFailed extends Schema.TaggedError<AiFailed, { readonly brand: unique symbol }>()('AiFailed', {
  cause: Schema.Defect(),
}) {}
const wrongHere = 'Something went wrong on the server'
const noAi = () =>
  refuse('invalid', 'This server has no key for an AI service. Whoever runs it can set one with AI_KEY')

/**
 * Has AI write the values of AI fields, one question for each record. What waits is in the database, so a
 * restart loses nothing.
 */
export class AiFields extends Context.Service<
  AiFields,
  {
    /** Has AI write a field of these records, also where a person wrote something. */
    readonly run: (
      actor: Actor,
      base: string,
      asked: FieldAsked & { readonly records: readonly string[] },
    ) => Effect.Effect<{ readonly asked: number; readonly usedToday: number; readonly mostADay: number }, Fails>
    /** Takes back what waits, and forgets what went wrong. Without records, all of the field that the person sees. */
    readonly cancel: (
      actor: Actor,
      base: string,
      asked: FieldAsked & { readonly records?: readonly string[] | undefined },
    ) => Effect.Effect<{ readonly canceled: number }, Fails>
    /** What waits and what went wrong, in the fields and records that this person sees. */
    readonly state: (actor: Actor, base: string) => Effect.Effect<AiState, Fails>
  }
>()('tables/AiFields') {
  static readonly layer = ({ ai, aDay: mostADay = usualADay, credits = 0 }: AiSettings) =>
    Layer.effect(
      AiFields,
      Effect.gen(function* () {
        const asks = yield* AiAsks,
          bases = yield* Bases,
          changes = yield* Changes,
          crowd = yield* Crowd,
          going = yield* Going,
          people = yield* People,
          rooms = yield* Rooms,
          time = yield* Time,
          turn = turnFor(changes, crowd),
          /** The questions that are on their way, with their base. */
          asking = new Map<string, string>(),
          telling = new Set<string>(),
          stopped = yield* Deferred.make<void>()
        let restUntil = 0,
          isClosed = false

        /** Lets the pages that show a base know that something else waits now, once for all of a second. */
        const tellSoon = (base: string) =>
          Effect.suspend(() => {
            if (telling.has(base)) return Effect.void
            telling.add(base)
            const tell = Effect.suspend(() => {
              telling.delete(base)
              return isClosed ? Effect.void : going.watch(rooms.tell(base, { kind: 'ai' }))
            })
            return Effect.asVoid(
              time.after(
                tellEvery,
                tell.pipe(Effect.ignoreCause({ log: 'Error', message: 'Something that was due failed:' })),
              ),
            )
          })
        /** Days go by the time zone of the base. */
        const today = Effect.fnUntraced(function* (base: string) {
          const { zone } = (yield* bases.whole(base)).base
          return momentOf(wallTime(zone, yield* time.now)).slice(0, 10)
        })
        const usedToday = (base: string) => Effect.flatMap(today(base), (day) => asks.usedOn(base, day))
        /** Notes what went wrong, and tries again after a while if that may help. */
        const fail = Effect.fnUntraced(function* (waiting: Waiting, problem: string, wait?: number) {
          yield* asks.fail(waiting, problem, wait === undefined ? null : (yield* time.now) + wait)
          yield* tellSoon(waiting.base)
        })

        /**
         * The one place that decides whether somebody may have AI fill a field: who sees it and may write in it. A
         * field whose prompt reads something hidden is hidden itself, so who sees it also sees all that AI reads.
         */
        const mayRun = Effect.fnUntraced(function* (actor: Actor, base: string, asked: FieldAsked) {
          const open = yield* bases.open(actor, base, 'editor'),
            table = yield* orRefuse(find('table', open.base.tables, asked.table)),
            field = yield* orRefuse(find('field', table.fields, asked.field))
          if (aiOf(field) === undefined)
            return yield* refuse('invalid', `${field.name} is not an AI field. Give it a prompt first`)
          return canWrite(open.base, table, field, open.role)
            ? { table, field, limited: open.limited }
            : yield* refuse('not_allowed', `You cannot change ${field.name}. An owner can say who may`)
        })
        /** The same question later, when the turn of a record comes. The person may have lost the base or the field by then. */
        const mayStill = ({ base, by, table: tableId, field: fieldId, record }: Waiting) =>
          Effect.map(bases.seen(base, [by]), (all) => {
            const seen = all.get(by),
              table = seen?.base.tables[tableId],
              field = table?.fields[fieldId]
            return (
              seen !== undefined &&
              table?.records[record] !== undefined &&
              field !== undefined &&
              canWrite(seen.base, table, field, seen.role)
            )
          })
        /** Where the question is about, or nothing if it is no longer wanted. */
        const placeOf = Effect.fnUntraced(function* (waiting: Waiting): Effect.fn.Return<Place | undefined, Fails> {
          const { base, table: tableId, field: fieldId, record, isByHand } = waiting,
            now = (yield* orNothing(bases.wholeOpen(base)))?.base,
            table = now?.tables[tableId],
            field = table?.fields[fieldId],
            row = table?.records[record]
          if (now === undefined || table === undefined || field === undefined || row === undefined) return undefined
          if (isByHand && !(yield* mayStill(waiting))) return undefined
          const isFree = row.values[field.id] === undefined || isByAi(row, field.id)
          return aiOf(field) === undefined || !(isByHand || isFree) ? undefined : { now, table, field, row }
        })

        /**
         * In one turn with the base: writes the value, through the same edit as everybody, unless the question was taken
         * back or asked anew. Gives why it could not be written. That is a value and no failure, because what was written
         * before it has to stay: the question no longer waits.
         */
        const write = (waiting: Waiting, value: Value | null) =>
          changes.alone(waiting.base, ({ write }) =>
            Effect.gen(function* () {
              const { table, field, record, turn, by, name, isQuiet } = waiting
              // From here on it does not wait, so what the change sets off is a new question.
              if (!(yield* asks.begin(waiting))) return undefined
              const place = yield* placeOf(waiting)
              if (place !== undefined) {
                const byName = `AI for ${name}`,
                  edits = [{ edit: 'setValues', table, records: [{ id: record, values: { [field]: value } }] }],
                  now = momentOf(yield* time.now),
                  context = { id: idsFrom(turn), by, byName, isOwner: false, now, isAi: true }
                const done = yield* orNo(
                  write(
                    { by, byName, via: 'ai', session: isQuiet ? afterOthers : 'ai' },
                    { changeId: turn, says: `AI: ${place.field.name}` },
                    (held) => orRefuse(request(held.base, edits, context, 'editor')),
                  ),
                )
                if (isNo(done) && done.code !== 'no_change') return done.message
              }
              yield* asks.forget(waiting)
              return undefined
            }),
          )
        const settle = Effect.fnUntraced(function* (waiting: Waiting, value: Value | null) {
          const done = yield* Effect.exit(write(waiting, value))
          if (Exit.isFailure(done)) yield* Effect.logError('An answer of AI could not be saved:', done.cause)
          const problem = Exit.isSuccess(done) ? done.value : wrongHere
          if (problem !== undefined) yield* fail(waiting, problem)
          yield* tellSoon(waiting.base)
        })

        type Question = ReturnType<typeof askFor>
        /** What AI says, or nothing if the server stops first. Then the question ends too. */
        const askAi = (question: Question): Effect.Effect<Answer | undefined, AiFailed> =>
          ai === undefined
            ? Effect.succeed({ problem: 'This server has no AI' })
            : Effect.raceFirst(
                Effect.tryPromise({
                  try: (signal) => ai({ ...question, signal }),
                  catch: (cause) => new AiFailed({ cause }),
                }),
                Effect.as(Deferred.await(stopped), undefined),
              )
        /** Holds what the answer costs while AI works on it, and takes it for an answer only. */
        const paid = Effect.fnUntraced(function* ({ base, by, turn }: Waiting, question: Question) {
          const settle = yield* hold(people.credits, {
              ...{ organization: yield* bases.organization(base), credits },
              ...{ person: by === 'ai' ? null : by, reference: turn, what: 'AI field' },
            }),
            answer = isClosed ? undefined : yield* askAi(question)
          if (answer === undefined) return undefined
          yield* settle('json' in answer)
          // Whether its person may still write here is asked before the answer is written.
          yield* crowd.load(base)
          return answer
        })
        const answered = Effect.fnUntraced(function* (waiting: Waiting, question: Question) {
          const done = yield* Effect.exit(paid(waiting, question))
          // It is still in the database, and is asked again after a restart.
          if (isClosed) return undefined
          if (Exit.isSuccess(done)) return done.value
          const failure = Result.getOrUndefined(Cause.findError(done.cause))
          if (failure?._tag === 'AccessUnreachable') return { problem: failure.message, tryAgain: true }
          if (failure?._tag === 'AccessRefused')
            return { problem: failure.message, tryAgain: failure.code === 'conflict' }
          yield* Effect.logError('A question to AI failed:', done.cause)
          return { problem: wrongHere }
        })
        const answer = Effect.fnUntraced(function* (waiting: Waiting, question: Question) {
          const answer: Answer | undefined = yield* answered(waiting, question)
          if (answer === undefined) return
          if ('json' in answer) {
            const now = (yield* orNothing(bases.wholeOpen(waiting.base)))?.base,
              field = now?.tables[waiting.table]?.fields[waiting.field],
              value = now === undefined || field === undefined ? null : readAnswer(now, field, answer.json)
            yield* isRefusal(value) ? fail(waiting, value.message) : settle(waiting, value)
            return
          }
          if (answer.rest !== undefined) restUntil = (yield* time.now) + answer.rest
          const wait = answer.tryAgain === true ? waits[waiting.tries] : undefined
          yield* fail(waiting, answer.problem, wait === undefined ? undefined : Math.max(wait, answer.rest ?? 0))
        })

        const take = Effect.fnUntraced(function* (waiting: Waiting) {
          const { base, isByHand } = waiting,
            place = yield* placeOf(waiting),
            setting = aiOf(place?.field)
          if (place === undefined || setting === undefined) {
            yield* asks.forget(waiting)
            yield* tellSoon(base)
            return
          }
          const { now, table, field, row } = place,
            inputs = inputsOf(setting).map((id) => table.fields[id])
          const hasText = inputs.some((input) => input !== undefined && cellText(now, table, row, input) !== '')
          const problem = inputs.includes(undefined)
            ? 'The prompt reads a field that was deleted. Change the prompt'
            : hasOptions(field) && field.options.length === 0
              ? `${field.name} has no options yet`
              : isByHand && !hasText
                ? 'The fields that the prompt reads are blank here'
                : undefined
          if (problem !== undefined) return yield* fail(waiting, problem)
          // What AI made of the text before goes with it.
          if (!hasText) return yield* settle(waiting, null)
          const day = yield* today(base)
          yield* asks.count(base, day)
          const question = askFor(now, table, row, field, setting, day)
          yield* Effect.suspend(() => {
            asking.set(waiting.turn, base)
            const over = Effect.suspend(() => {
              asking.delete(waiting.turn)
              return alarm.start
            })
            return going.start('A question to AI', Effect.ensuring(answer(waiting, question), over))
          })
        })
        /** Asks what is due, a few at a time, and of each base only as much as it may ask today. The rest keeps waiting. */
        const start = Effect.fnUntraced(function* (now: number) {
          for (const base of yield* asks.basesDue(now)) {
            for (;;) {
              // One that is answered while we read is still among what we read.
              const before = new Set(asking.keys()),
                here = [...asking.values()].filter((other) => other === base).length
              if (here >= atOnceForABase || asking.size >= atOnce) break
              if ((yield* usedToday(base)) >= mostADay) break
              // The answer to the one before may have asked for a rest.
              if ((yield* time.now) < restUntil) return
              const due = yield* asks.due(base, now, here + 1),
                next = due.find(({ turn }) => !before.has(turn))
              if (next === undefined || isClosed) break
              yield* take(next)
            }
          }
        })
        const look: Effect.Effect<void> = Effect.gen(function* () {
          const now = yield* time.now
          if (now >= restUntil) yield* start(now)
        }).pipe(Effect.ignoreCause({ log: 'Error', message: 'AI fields could not be looked after:' }))
        const alarm: Alarm = yield* makeAlarm(
          look,
          Effect.flatMap(time.now, (now) => (restUntil > now ? Effect.succeed(restUntil) : asks.next(now))),
        )

        /** With each change: what is settled by it no longer waits, and what AI should write anew does. */
        const follow = Effect.fnUntraced(function* (base: string, change: Change, before: Base, after: Base) {
          const forgotten = yield* asks.settledBy(base, change),
            due = ai === undefined ? [] : aiDue(before, after, change.puts)
          if (due.length > 0) {
            const person = after.people?.[change.by]
            const asker: Asker = {
              by: person === undefined ? 'ai' : change.by,
              name: person?.name ?? change.byName.replace(/^AI for /, ''),
              isByHand: false,
              isQuiet: isQuiet(change),
            }
            yield* asks.ask(base, due, asker, (yield* time.now) + quietFor)
          }
          return { forgotten, due: due.length }
        })
        changes.watch((base, change, before, after) =>
          Effect.map(follow(base, change, before, after), ({ forgotten, due }) =>
            forgotten === 0 && due === 0
              ? undefined
              : Effect.andThen(tellSoon(base), due > 0 ? alarm.wait : Effect.void),
          ),
        )
        yield* Effect.addFinalizer(() =>
          Effect.suspend(() => {
            isClosed = true
            return Deferred.succeed(stopped, undefined)
          }),
        )
        if (ai !== undefined) yield* alarm.soon

        return AiFields.of({
          run: Effect.fn('AiFields.run')(function* (actor, base, asked) {
            // Every refusal comes before the one thing that is written.
            yield* turn(actor, base, () =>
              Effect.gen(function* () {
                const { table, field, limited } = yield* mayRun(actor, base, asked)
                if (ai === undefined) return yield* noAi()
                const missing = asked.records.find((id) => !Object.hasOwn(table.records, id)),
                  cells = [...new Set(asked.records)].map((record) => ({ table: table.id, field: field.id, record }))
                if (missing !== undefined)
                  return yield* refuse('not_there', `There is no record ${missing} in ${table.name}`)
                const waiting = yield* asks.waiting(base)
                if (waiting + cells.length > mostWaiting)
                  return yield* refuse(
                    'too_large',
                    `At most ${mostWaiting} records of a base can wait for AI${limited ? '. Ask for fewer, or wait a while' : `, and ${waiting} do`}`,
                  )
                const { id, name } = actor.person
                yield* asks.ask(base, cells, { by: id, name, isByHand: true, isQuiet: false }, yield* time.now)
              }),
            )
            yield* tellSoon(base)
            yield* alarm.start
            return { asked: new Set(asked.records).size, usedToday: yield* usedToday(base), mostADay }
          }),
          cancel: Effect.fn('AiFields.cancel')(function* (actor, base, asked) {
            const canceled = yield* turn(actor, base, () =>
              Effect.gen(function* () {
                const { table, field } = yield* mayRun(actor, base, asked),
                  records = (asked.records ?? Object.keys(table.records)).filter((id) =>
                    Object.hasOwn(table.records, id),
                  )
                return yield* asks.cancel(base, table.id, field.id, records)
              }),
            )
            yield* tellSoon(base)
            return { canceled }
          }),
          state: Effect.fn('AiFields.state')(function* (actor, base) {
            const { tables } = (yield* bases.open(actor, base)).base,
              fields = new Map<string, OfField>()
            for (const { table, field, record, isWaiting, problem } of yield* asks.of(base)) {
              if (tables[table]?.records[record] === undefined || aiOf(tables[table].fields[field]) === undefined)
                continue
              const place = `${table}/${field}`,
                one: OfField = fields.get(place) ?? { table, field, waiting: [], problems: [] }
              fields.set(
                place,
                isWaiting
                  ? { ...one, waiting: [...one.waiting, record], ...(problem === null ? {} : { trouble: problem }) }
                  : { ...one, problems: [...one.problems, { record, says: String(problem) }] },
              )
            }
            return {
              isOn: ai !== undefined,
              usedToday: yield* usedToday(base),
              mostADay,
              fields: [...fields.values()],
            }
          }),
        })
      }),
    ).pipe(Layer.provide(AiAsks.layer))
}
