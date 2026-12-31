/** What an agent or a program can do. The MCP tools, the HTTP API and its description are all made from these. */
import { action, type Reply, refusal } from '@agent-kit/product/effect'
import { type Fields, inputOf } from '@agent-tables/engine/schema'
import { Cause, Context, Effect, Exit, Option, Schema } from 'effect'
import { type Fails, NotAllowed, type Outage, refusals } from '../data/refusals.ts'
import { type Agent as AgentShape, mayOnlyRead } from '../rules/people.ts'
import { printOf } from '../rules/tokens.ts'
import { Crowd } from '../services/crowd.ts'

/** Who calls. Only the doors for agents and programs give one. */
export class Agent extends Context.Service<Agent, AgentShape>()('tables/Agent') {}
/** What asked for something, as the log names it. */
export const Asked = Context.Reference<string>('tables/Asked', { defaultValue: () => 'An action' })

/** What Agent Access says no to, in its own words. */
export class Elsewhere extends Schema.TaggedError<Elsewhere, { readonly brand: unique symbol }>()('Elsewhere', {
  status: Schema.Number,
  code: Schema.String,
  message: Schema.String,
}) {
  readonly anywhere = true
}
/** What everybody hears of a mistake of ours. The details are for whoever runs the server. */
export class Broken extends refusal<Broken>()('Broken', { status: 500, code: 'broken' }) {
  readonly anywhere = true
}
/** What an agent hears that may only read, and wants to change something. */
export const onlyReads = new NotAllowed({ message: mayOnlyRead })
export const broken = new Broken({ message: 'Something went wrong here. Try again' })

const logged = Effect.fnUntraced(function* (error: unknown) {
  yield* Effect.logError(`${yield* Asked} failed:`, error)
  return yield* broken
})
const outages: Readonly<Record<Outage['_tag'], true>> = {
  AccessRefused: true,
  AccessUnreachable: true,
  ConstraintViolation: true,
  DatabaseUnavailable: true,
  LockTimeout: true,
  SerializationFailure: true,
  StorageUnavailable: true,
  UniqueViolation: true,
  FileTooLarge: true,
}
const isOutage = (error: { readonly _tag: string }): error is Outage => Object.hasOwn(outages, error._tag)
/** Turns whatever a service ended with into what the outside may know, and tells the log the rest. */
export const outward = <A, E extends { readonly _tag: string }, R>(
  work: Effect.Effect<A, E, R>,
): Effect.Effect<A, Exclude<E, Outage> | Elsewhere | Broken, R> =>
  Effect.flatMap(Effect.exit(work), (exit): Effect.Effect<A, Exclude<E, Outage> | Elsewhere | Broken> => {
    if (Exit.isSuccess(exit)) return Effect.succeed(exit.value)
    const { cause } = exit
    // Who asked went away, or the server stops.
    if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt
    const error = Option.getOrUndefined(Cause.findErrorOption(cause))
    if (error === undefined) return logged(Cause.squash(cause))
    if (!isOutage(error)) return Effect.fail(error as Exclude<E, Outage>)
    if (error._tag !== 'AccessRefused' && error._tag !== 'AccessUnreachable') return logged(error)
    const { status, code, message } = error
    return Effect.fail(new Elsewhere({ status, code, message }))
  })

/** What Agent Kit needs to know beyond the rest of an action. */
interface ForKit {
  /** The fields that together name what it opens. */
  readonly reference?: readonly string[]
  /** On the action that lists what somebody worked on last. It names the input that takes words to look for. */
  readonly home?: string
}
interface Definition<Name extends string, Shape extends Fields, Answer extends Schema.Constraint, R> {
  readonly name: Name
  readonly description: string
  /** `read` changes nothing. */
  readonly scope: 'read' | 'write'
  /** Left out: GET for `read`, else POST. */
  readonly method?: 'GET' | 'POST'
  /** Under /v1. A part such as :base is taken from the input. */
  readonly path: `/${string}`
  /** Agent Kit offers it too. */
  readonly kit?: ForKit
  /** Its result opens the panel beside a chat. */
  readonly opensPanel?: true
  readonly input: Shape
  readonly answer: Answer
  /** Left out: any of them, for a rule of the engine can end in each. */
  readonly errors?: readonly (typeof refusals)[number][]
  readonly run: (
    input: Schema.Struct.Type<Shape>,
    agent: AgentShape,
  ) => Effect.Effect<Answer['Type'] | Reply<Answer['Type']>, Fails, R>
}

const sorted = (_: string, value: unknown) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value
/**
 * Agents give their changes simple IDs, such as undo-1, and another chat of the same person has used them already. So a
 * change is known by its ID together with what was asked. An edit may come again on top of a newer revision.
 */
function ownId<Asked extends object>(name: string, asked: Asked): Asked {
  const wish = 'edits' in asked ? { ...asked, revision: undefined } : asked
  return { ...asked, changeId: printOf(JSON.stringify([name, wish], sorted)) }
}
export const fingerprint = (input: object) => printOf(JSON.stringify(input, sorted))

export function act<
  const Name extends string,
  const Shape extends Fields,
  Answer extends Schema.Constraint,
  R = never,
>({ kit, input, errors = refusals, run, ...about }: Definition<Name, Shape, Answer, R>) {
  const { name, scope } = about
  const contract = kit && {
    ...{ actionVersion: 1, retry: scope === 'read' ? ('read' as const) : ('reconcile' as const) },
    ...(kit.reference && { reference: [...kit.reference] }),
    ...(kit.home !== undefined && { home: { search: kit.home } }),
  }
  return action({
    ...about,
    kit: contract ?? false,
    input: inputOf(input),
    errors,
    run: (asked: Schema.Struct.Type<Shape>) =>
      outward(
        Effect.gen(function* () {
          const agent = yield* Agent
          // An import that only says what it would do changes nothing.
          const isLook = scope === 'read' || ('preview' in asked && asked.preview === true)
          if (!isLook && !agent.mayEdit) return yield* onlyReads
          if ('base' in asked && typeof asked.base === 'string') yield* (yield* Crowd).load(asked.base)
          return yield* run('changeId' in asked && asked.changeId !== undefined ? ownId(name, asked) : asked, agent)
        }),
      ),
  })
}
