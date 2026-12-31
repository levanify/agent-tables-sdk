/** The server as services on Effect, for a program that starts it in this way. `index.ts` has the same with promises. */
import type { People } from '@agent-access/client'
import { layerFrom } from '@agent-access/client/effect'
import type { Bucket, Database } from '@agent-kit/database'
import { Database as DatabaseLayer } from '@agent-kit/database/effect'
import { Stopping, webHandler } from '@agent-kit/product/effect'
import { Deferred, Effect, Layer, ManagedRuntime } from 'effect'
import { Site } from './actions/site.ts'
import { type Clock, timeBy } from './clock.ts'
import { tablesApp } from './edge/app.ts'
import type { Ai } from './rules/asks.ts'
import type { FileLimits } from './rules/files.ts'
import type { MapTiles } from './rules/maps.ts'
import { newToken } from './rules/tokens.ts'
import { allOfTables } from './services/all.ts'
import { Going } from './services/going.ts'
import { plainLog } from './services/log.ts'
import type { Mail } from './services/mail.ts'
import { Time } from './services/time.ts'

export { tablesApp }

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
/** The services that the app of `tablesApp` works with. They end with the scope, and the database after them. */
export function tablesLayer(
  settings: Settings,
  database: Layer.Layer<DatabaseLayer> = DatabaseLayer.layerFrom(settings.database),
) {
  const { bucket, people, checkEvery, sendTo = [], fileLimits, mail, proxies = 0, maps, clock } = settings,
    { ai, aiPerDay, aiCredits, secret = newToken() } = settings,
    origin = new URL(settings.origin).origin
  const last = Effect.andThen(
    Effect.promise(() => settings.database.close()),
    // Until Agent Access has heard of it all.
    Effect.promise(() => people.recorded()),
  )
  return allOfTables({
    ...{ origin, secret, checkEvery, sendTo, mail, bucket, fileLimits, maps },
    ai: { ai, aDay: aiPerDay, credits: aiCredits },
  }).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        ...([database, layerFrom(people)] as const),
        ...([
          clock === undefined ? Time.layer : timeBy(clock),
          Layer.succeed(Site, { origin, proxies, maps }),
        ] as const),
      ),
    ),
    Layer.provideMerge(Layer.merge(plainLog, Layer.effectDiscard(Effect.addFinalizer(() => last)))),
  )
}
/** The server with promises, on a database of effects beside that of promises. Both are the same one. */
export function tablesOn(
  database: Layer.Layer<DatabaseLayer>,
  settings: Settings,
): { readonly app: TablesApp; readonly close: () => Promise<void> } {
  const app = tablesApp(new URL(settings.origin).origin),
    stopping = Deferred.makeUnsafe<void>(),
    runtime = ManagedRuntime.make(Layer.merge(tablesLayer(settings, database), Layer.succeed(Stopping, stopping)))
  // Workflows go on where they stopped, also before the first request.
  const handler = runtime.runPromise(
    Effect.gen(function* () {
      const { watch } = yield* Going,
        handle = yield* webHandler(app),
        // Not on the runtime itself, which cuts off what runs on it when it is closed.
        run = Effect.runPromiseWith(yield* Effect.context<never>())
      return (request: Request, peer?: string) => run(watch(Effect.promise(() => handle(request, peer))))
    }),
  )
  const fetch = (request: Request, connection?: Connection) =>
    handler.then((handle) => handle(request, connection?.incoming?.socket?.remoteAddress))
  return {
    app: {
      fetch,
      request: (path, init, connection) =>
        fetch(path instanceof Request ? path : new Request(new URL(path, 'http://localhost'), init), connection),
      routes: [...(app.open ?? []), ...app.routes].flatMap(({ methods, path }) =>
        path === '/mcp' ? { method: 'ALL', path } : methods.map((method) => ({ method, path })),
      ),
    },
    /** Lets what is going on come to an end, closes the database, and waits until Agent Access has heard of it all. */
    close: () => Effect.runPromise(Effect.andThen(Deferred.succeed(stopping, undefined), runtime.disposeEffect)),
  }
}
