import type { People } from '@agent-access/client'
import { layerFrom } from '@agent-access/client/effect'
import type { Bucket, Database } from '@agent-kit/database'
import { Database as DatabaseLayer } from '@agent-kit/database/effect'
import { Stopping, webHandler } from '@agent-kit/product/effect'
import { Deferred, Exit, Layer, ManagedRuntime } from 'effect'
import { Site } from './actions/site.ts'
import { AiFields } from './ai.ts'
import type { Ai } from './asks.ts'
import { Automation } from './automation.ts'
import { type Clock, realClock, timeBy } from './clock.ts'
import { tablesApp } from './edge/app.ts'
import type { FileLimits } from './files.ts'
import { Forms } from './forms.ts'
import { Going } from './going.ts'
import { Inbox } from './inbox.ts'
import { Rooms } from './live.ts'
import type { Mail } from './mail.ts'
import { aiFieldsFrom, automationFrom, formsFrom, inboxFrom, roomsFrom, syncsFrom, viewLinksFrom } from './moving.ts'
import { oldCore } from './old-core.ts'
import type { MapTiles } from './rules/maps.ts'
import { newToken } from './rules/tokens.ts'
import { coreLayer } from './services/core.ts'
import { Going as GoingOn } from './services/going.ts'
import { plainLog } from './services/log.ts'
import { Time } from './services/time.ts'
import { Syncs } from './syncs.ts'
import { ViewLinks } from './view-links.ts'

export { type Bucket, bucketFrom } from '@agent-kit/database'
export type { Ai, Answer, Ask } from './asks.ts'
export { type ClaudeSettings, claude, usualModel } from './claude.ts'
export { type Mail, smtpMail } from './mail.ts'
export { mayBeFramed } from './rules/framing.ts'
export { type MapTiles, pagePolicy, readMaps } from './rules/maps.ts'
export { openStore, type StoreSettings } from './store.ts'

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
/** What `@agent-access/client` has to know about Agent Tables. */
export const peopleOf = (origin: string) =>
  ({
    ...{ project: 'tables', origin: new URL(origin).origin, resource: new URL('/mcp', origin).href },
    scopes: ['read', 'write', 'publish'],
  }) as const
/** How long what is going on may take when the server stops, in milliseconds. */
const longestEnd = 10_000
/** What can be put behind any server that gives a `Request` and takes a `Response`. */
export interface TablesApp {
  /** `incoming` is what Node has about the connection. Without it, visitors without an account are one. */
  readonly fetch: (request: Request, connection?: Connection) => Promise<Response>
  /** The same with a path, for tests. */
  readonly request: (path: string | Request, init?: RequestInit) => Promise<Response>
  /** Every address, for documents. */
  readonly routes: readonly { readonly method: string; readonly path: string }[]
}
interface Connection {
  readonly incoming?: { readonly socket?: { readonly remoteAddress?: string | undefined } }
}
export const createTables = (settings: Settings) => tablesOn(DatabaseLayer.layerFrom(settings.database), settings)
/** The same with a database of effects beside that of promises. Both are the same one. */
export function tablesOn(
  database: Layer.Layer<DatabaseLayer>,
  settings: Settings,
): { readonly app: TablesApp; readonly close: () => Promise<void> } {
  const { layer, watch, close } = partsOn(database, settings),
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
      request: (path, init) =>
        fetch(path instanceof Request ? path : new Request(new URL(path, 'http://localhost'), init)),
      routes: [...(app.open ?? []), ...app.routes].flatMap(({ methods, path }) =>
        path === '/mcp' ? { method: 'ALL', path } : methods.map((method) => ({ method, path })),
      ),
    },
    close: async () => {
      Deferred.doneUnsafe(stopping, Exit.void)
      await close()
      await runtime.dispose()
    },
  }
}
/** The services of the server, and what ends them. */
export function partsOn(database: Layer.Layer<DatabaseLayer>, settings: Settings) {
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
  const runtime = ManagedRuntime.make(
    coreLayer({ bucket, limits: fileLimits }).pipe(
      Layer.provideMerge(
        Layer.mergeAll(database, layerFrom(people), settings.clock === undefined ? Time.layer : timeBy(settings.clock)),
      ),
      Layer.provideMerge(GoingOn.layer),
      Layer.provideMerge(plainLog),
    ),
  )
  const { turns, crowd, files, bases } = oldCore(runtime, fileLimits)
  const going = new Going(),
    // Before the workflows, so that what sets one off is told before what it does.
    inbox = new Inbox({ db, bases, crowd, people, clock, going }, new URL(origin).origin, mail),
    automation = new Automation({ db, turns, bases, crowd, people, clock, going }, sendTo, mail),
    forms = new Forms(db, bases, files, automation, clock, going),
    links = new ViewLinks({ db, bases, crowd, files, clock }, { key: secret, origin: new URL(origin).origin, maps }),
    syncs = new Syncs({ db, bases, people, files, clock, going }, (base, url) => automation.readFrom(base, url)),
    rooms = new Rooms(bases, inbox, crowd, going, checkEvery),
    aiFields = new AiFields(
      { db, bases, crowd, people, clock, going, tell: (base) => rooms.tell(base, { kind: 'ai' }) },
      ai,
      aiPerDay,
      aiCredits,
    )
  const here = Layer.succeed(Site, { origin: new URL(origin).origin, proxies, maps })
  return {
    layer: Layer.mergeAll(
      ...[automationFrom(automation), inboxFrom(inbox), formsFrom(forms), viewLinksFrom(links)],
      ...[syncsFrom(syncs), aiFieldsFrom(aiFields), roomsFrom(rooms), here, plainLog],
    ).pipe(Layer.provideMerge(Layer.effectContext(runtime.contextEffect))),
    watch: <T>(work: Promise<T>) => going.watch(work),
    /** Lets what is going on come to an end, closes the database, and waits until Agent Access has heard of it all. */
    close: async (): Promise<void> => {
      rooms.close()
      inbox.close()
      forms.close()
      syncs.close()
      automation.close()
      aiFields.close()
      await going.over(longestEnd)
      await runtime.dispose()
      await db.close()
      await people.recorded()
    },
  }
}
