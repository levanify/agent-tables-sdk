/** The server as services on Effect, for a program that starts it in this way. `index.ts` has the same with promises. */
import type { People } from '@agent-access/client'
import { layerFrom } from '@agent-access/client/effect'
import type { Bucket, Database } from '@agent-kit/database'
import { Database as DatabaseLayer } from '@agent-kit/database/effect'
import { Stopping, webHandler } from '@agent-kit/product/effect'
import { Deferred, Effect, Layer, ManagedRuntime, References } from 'effect'
import { Site } from './actions/site.ts'
import { AiFields } from './ai.ts'
import type { Ai } from './asks.ts'
import { Automation } from './automation.ts'
import { type Clock, realClock, timeBy } from './clock.ts'
import { tablesApp } from './edge/app.ts'
import type { FileLimits } from './files.ts'
import { Forms } from './forms.ts'
import { Going } from './going.ts'
import { oldRooms } from './live.ts'
import type { Mail } from './mail.ts'
import { aiFieldsFrom, automationFrom, formsFrom, syncsFrom, viewLinksFrom } from './moving.ts'
import { oldCore } from './old-core.ts'
import type { MapTiles } from './rules/maps.ts'
import { newToken } from './rules/tokens.ts'
import { coreLayer } from './services/core.ts'
import { Going as GoingOn } from './services/going.ts'
import { Inbox } from './services/inbox.ts'
import { Rooms } from './services/live.ts'
import { plainLog } from './services/log.ts'
import { Time } from './services/time.ts'
import { Syncs } from './syncs.ts'
import { ViewLinks } from './view-links.ts'

export interface Settings {
  /** What `openStore` gives. It is closed with everything else. */
  readonly database: Database
  /** Where the contents of files go, from `bucketFrom` of `@agent-kit/database`. Into the database if left out. */
  readonly bucket?: Bucket | undefined
  /** The address people open. Changes from pages at any other address are refused. */
  readonly origin: string
  /** Who comes in, and what they belong to: `readPeople` of `@agent-access/client`, with `peopleOf` of the origin. */
  readonly people: People
  /** Milliseconds between two looks at whether everybody who has a base open may still have it. */
  readonly checkEvery?: number
  /** Hosts that workflows may post records to, such as "hooks.example.com". None if left out. */
  readonly sendTo?: readonly string[]
  /** How many bytes one file, and all files of one base, may take. 25 MB and 1 GB if left out. */
  readonly fileLimits?: FileLimits
  /**
   * Sends the emails of workflows, and to people their unread notifications unless they switch that off.
   * `smtpMail` makes one. Without it, there are none.
   */
  readonly mail?: Mail | undefined
  /**
   * What addresses of shared views are made with. Keep it outside the database, and keep it the same: with another
   * one, links still work, but an address can no longer be copied again. A new one each time if left out.
   */
  readonly secret?: string
  /** How many proxies stand in front, so that it knows visitors apart. None if left out. */
  readonly proxies?: number
  /** What writes AI fields, such as `claude({ key })`. Without it, everything else works. */
  readonly ai?: Ai | undefined
  /** How many records AI may write for one base on one day. 1,000 if left out. */
  readonly aiPerDay?: number | undefined
  /** What one answer of AI costs, where Agent Access counts credits. Nothing if left out. */
  readonly aiCredits?: number | undefined
  /** Pictures for maps, from `readMaps`. If left out, maps draw land and borders that come with the app. */
  readonly maps?: MapTiles | undefined
  /** For tests, so that nobody has to wait for a schedule. */
  readonly clock?: Clock
}
/** How long what is going on may take when the server stops, in milliseconds. */
const longestEnd = 10_000
/** The same for a program of its own, which is cut off after ten seconds, with the last answers before it. */
const longestEndOfProgram = 8_500
/** What can be put behind any server that gives a `Request` and takes a `Response`. */
export interface TablesApp {
  /** `incoming` is what Node has about the connection. Without it, visitors without an account are one. */
  readonly fetch: (request: Request, connection?: Connection) => Promise<Response>
  /** The same with a path, for tests. */
  readonly request: (path: string | Request, init?: RequestInit, connection?: Connection) => Promise<Response>
  /** Every address, for documents. */
  readonly routes: readonly { readonly method: string; readonly path: string }[]
}
interface Connection {
  readonly incoming?: { readonly socket?: { readonly remoteAddress?: string | undefined } }
}
/** The same with a database of effects beside that of promises. Both are the same one. */
export function tablesOn(
  database: Layer.Layer<DatabaseLayer>,
  settings: Settings,
): { readonly app: TablesApp; readonly close: () => Promise<void> } {
  const { layer, watch, close } = partsOn(database, settings, longestEnd),
    origin = new URL(settings.origin).origin,
    app = tablesApp(origin),
    stopping = Deferred.makeUnsafe<void>(),
    runtime = ManagedRuntime.make(Layer.merge(layer, Layer.succeed(Stopping, stopping)))
  let handler: Promise<(request: Request, peer?: string) => Promise<Response>> | undefined
  const fetch = (request: Request, connection?: Connection) => {
    handler ??= runtime.runPromise(webHandler(app))
    return watch(handler.then((handle) => handle(request, connection?.incoming?.socket?.remoteAddress)))
  }
  return {
    app: {
      fetch,
      request: (path, init, connection) =>
        fetch(path instanceof Request ? path : new Request(new URL(path, 'http://localhost'), init), connection),
      routes: [...(app.open ?? []), ...app.routes].flatMap(({ methods, path }) =>
        path === '/mcp' ? { method: 'ALL', path } : methods.map((method) => ({ method, path })),
      ),
    },
    close: () =>
      Deferred.succeed(stopping, undefined).pipe(
        Effect.andThen(close),
        Effect.andThen(runtime.disposeEffect),
        Effect.runPromise,
      ),
  }
}
/** The services that the app of `tablesApp` works with. They end with the scope. */
export const tablesLayer = (settings: Settings, database = DatabaseLayer.layerFrom(settings.database)) =>
  Layer.unwrap(
    Effect.map(
      Effect.acquireRelease(
        Effect.sync(() => partsOn(database, settings, longestEndOfProgram)),
        ({ close }) => close,
      ),
      ({ layer }) => layer,
    ),
  )
/** The services of the server, and what ends them. */
function partsOn(database: Layer.Layer<DatabaseLayer>, settings: Settings, longest: number) {
  const {
    database: db,
    bucket,
    origin,
    people,
    checkEvery,
    sendTo = [],
    fileLimits,
    mail,
    proxies = 0,
    ai,
    aiPerDay,
    aiCredits,
    maps,
    secret = newToken(),
    clock = realClock,
  } = settings
  const home = new URL(origin).origin
  // Listeners hear in the order in which the parts are made here. What sets a workflow off is told before what it does.
  const first = ManagedRuntime.make(
      Inbox.layer({ origin: home, mail }).pipe(
        Layer.provideMerge(coreLayer({ bucket, limits: fileLimits })),
        Layer.provideMerge(
          Layer.mergeAll(
            ...([database, layerFrom(people)] as const),
            settings.clock === undefined ? Time.layer : timeBy(settings.clock),
          ),
        ),
        Layer.provideMerge(GoingOn.layer),
        Layer.provideMerge(Layer.merge(plainLog, Layer.succeed(References.LogToStderr, true))),
      ),
    ),
    old = oldCore(first, fileLimits),
    going = new Going(),
    automation = new Automation({ db, ...old, people, clock, going }, sendTo, mail)
  const runtime = ManagedRuntime.make(
    Rooms.layer({ checkEvery }).pipe(Layer.provideMerge(Layer.effectContext(first.contextEffect))),
  )
  // All of it is there before the first request.
  const { crowd, files, bases } = oldCore(runtime, fileLimits),
    rooms = oldRooms(runtime)
  void runtime.runPromise(Effect.void)
  const forms = new Forms(db, bases, files, automation, clock, going),
    links = new ViewLinks({ db, bases, crowd, files, clock }, { key: secret, origin: home, maps }),
    syncs = new Syncs({ db, bases, people, files, clock, going }, (base, url) => automation.readFrom(base, url)),
    aiFields = new AiFields(
      { db, bases, crowd, people, clock, going, tell: (base) => rooms.tell(base, { kind: 'ai' }) },
      ai,
      aiPerDay,
      aiCredits,
    )
  const here = Layer.succeed(Site, { origin: new URL(origin).origin, proxies, maps })
  return {
    layer: Layer.mergeAll(
      ...[automationFrom(automation), formsFrom(forms), viewLinksFrom(links)],
      ...[syncsFrom(syncs), aiFieldsFrom(aiFields), here],
    ).pipe(Layer.provideMerge(Layer.effectContext(runtime.contextEffect))),
    watch: <T>(work: Promise<T>) => going.watch(work),
    /** Lets what is going on come to an end, closes the database, and waits until Agent Access has heard of it all. */
    close: Effect.gen(function* () {
      for (const part of [forms, syncs, automation, aiFields]) part.close()
      yield* Effect.promise(() => going.over(longest))
      yield* runtime.disposeEffect
      yield* first.disposeEffect
      yield* Effect.promise(() => db.close())
      yield* Effect.promise(() => people.recorded())
    }),
  }
}

export { tablesApp }
