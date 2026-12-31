/**
 * What a page can ask, for people who are signed in and for visitors without an account. A definition says what comes in
 * and gives data or a refusal. It knows nothing of requests and answers: the edge makes a route of each.
 */
import { Context, Data, Effect, type Schema } from 'effect'
import type { Fails, TooLarge } from '../../data/refusals.ts'
import type { Broken } from '../action.ts'
import { exactly, known, parsed } from '../reading.ts'
import { Person } from '../who.ts'

/** Whoever has no account, as far as tries are counted. */
export class Visitor extends Context.Service<Visitor, string>()('tables/Visitor') {}

/** Content that a browser may keep, if it asks each time whether it still is the same. */
export class Kept extends Data.TaggedClass('Kept')<{
  /** Another one for other content. */
  readonly print: string
  readonly headers: Readonly<Record<string, string>>
  /** Read only for who does not have it yet. */
  readonly content: Effect.Effect<string | Uint8Array<ArrayBuffer>, Fails>
}> {}
/** A table to download. */
export class Csv extends Data.TaggedClass('Csv')<{ readonly name: string; readonly text: string }> {}

interface Limit {
  readonly most: number
  readonly refusal?: TooLarge | Broken
}
interface Content {
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly text: string
}
type Texts = Readonly<Record<string, string | undefined>>
/** What the edge has of a request. */
export interface Given {
  readonly params: Texts
  readonly query: Texts
  readonly header: (name: string) => string | undefined
  /** The body. Without a limit it is what the door has read. */
  readonly read: (limit: Limit | undefined) => Effect.Effect<Content, TooLarge | Broken>
}

type Plain<Name extends string> = Name extends `${infer Needed}?` ? Needed : Name
type Names<Path extends string> = Path extends `${string}:${infer Name}/${infer Rest}`
  ? Plain<Name> | Names<`/${Rest}`>
  : Path extends `${string}:${infer Name}`
    ? Plain<Name>
    : never
interface At<Path extends string> {
  /** The named parts of the address. One that may be left out is empty then. */
  readonly params: Readonly<Record<Names<Path>, string>>
  readonly header: Given['header']
}
interface Asked<Path extends string, Body, Query> extends At<Path> {
  readonly body: Body
  readonly query: Query
  /** The body as it came. */
  readonly sent: Content
}
/** Data for whoever asked, or nothing where it is done. */
type Said<E, R> = Effect.Effect<object, E, R> | Effect.Effect<void, E, R>
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'
interface Definition<Path extends string, Body, Query, By, First, Limits, R> {
  readonly method: Method
  readonly path: Path
  /** What has to hold before anything is read of the body. */
  readonly first?: (at: At<Path>, by: By) => Effect.Effect<unknown, Fails, First>
  /** How large the body may be, where it is not what is usual for a page. */
  readonly limit?: Effect.Effect<Limit, never, Limits>
  /** What the body has to be. Fields that are not known are left out. */
  readonly body?: Schema.ConstraintDecoder<Body>
  /** Refuses fields of the body that are not known. */
  readonly isExact?: true
  readonly query?: Schema.ConstraintDecoder<Query>
  readonly run: (asked: Asked<Path, Body, Query>, by: By) => Said<Fails, R>
}
/** One thing that can be asked, ready for the edge. */
export interface Asking<R> {
  readonly method: Method
  readonly path: `/${string}`
  readonly answer: (given: Given) => Said<Fails | Broken, R>
}
type Needs<Asks extends readonly Asking<unknown>[]> = Asks[number] extends Asking<infer R> ? R : never
/** Several of them as one list, which needs whatever any of them needs. */
export const together = <const Asks extends readonly Asking<unknown>[]>(...asks: Asks) =>
  asks as readonly Asking<unknown>[] as readonly Asking<Needs<Asks>>[]

const paramsIn = <Path extends string>(path: Path, params: Texts) =>
  Object.fromEntries(
    [...path.matchAll(/:(\w+)/g)].map(([, name = '']) => [name, params[name] ?? '']),
  ) as At<Path>['params']

const askingBy =
  <By, Who>(who: Effect.Effect<By, never, Who>) =>
  <const Path extends `/${string}`, Body = undefined, Query = undefined, First = never, Limits = never, R = never>(
    definition: Definition<Path, Body, Query, By, First, Limits, R>,
  ): Asking<Who | First | Limits | R> => {
    const { method, path, first, limit, body, isExact, query, run } = definition
    const bodyIn = (text: string) =>
      body === undefined
        ? Effect.succeed(undefined as Body)
        : Effect.flatMap(parsed(text), (given) => (isExact ? exactly : known)(body, given))
    const queryIn = (given: Texts) => (query === undefined ? Effect.succeed(undefined as Query) : known(query, given))
    return {
      method,
      path,
      answer: Effect.fnUntraced(function* ({ params, query, header, read }) {
        const by = yield* who,
          at = { params: paramsIn(path, params), header }
        if (first !== undefined) yield* first(at, by)
        const sent = yield* read(limit === undefined ? undefined : yield* limit)
        return yield* run({ ...at, sent, body: yield* bodyIn(sent.text), query: yield* queryIn(query) }, by)
      }),
    }
  }
/** For people who are signed in. */
export const forPerson = askingBy(Person)
/** For everybody. What lets somebody in is in the address, or a password. */
export const forVisitor = askingBy(Visitor)
