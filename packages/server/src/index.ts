import type { People } from '@agent-access/client'
import { layerFrom } from '@agent-access/client/effect'
import type { Bucket, Database } from '@agent-kit/database'
import { Database as DatabaseLayer } from '@agent-kit/database/effect'
import { Effect, Layer, ManagedRuntime, References } from 'effect'
import { Automation } from './automation.ts'
import { type Clock, realClock, timeBy } from './clock.ts'
import type { FileLimits } from './files.ts'
import { oldForms } from './forms.ts'
import { Going } from './going.ts'
import { createApp } from './http.ts'
import { oldRooms, promised } from './live.ts'
import type { Mail } from './mail.ts'
import type { MapTiles } from './maps.ts'
import { automationFrom } from './moving.ts'
import { oldCore } from './old-core.ts'
import type { Ai } from './rules/asks.ts'
import { newToken } from './rules/tokens.ts'
import { AiFields } from './services/ai.ts'
import { coreLayer } from './services/core.ts'
import { Forms } from './services/forms.ts'
import { Going as GoingOn } from './services/going.ts'
import { Inbox } from './services/inbox.ts'
import { Rooms } from './services/live.ts'
import { Syncs } from './services/syncs.ts'
import { Time } from './services/time.ts'
import { ViewLinks } from './services/view-links.ts'
import { oldLinks } from './view-links.ts'

export { type Bucket, bucketFrom } from '@agent-kit/database'
export { type ClaudeSettings, claude, usualModel } from './claude.ts'
export { mayBeFramed } from './framing.ts'
export { type Mail, smtpMail } from './mail.ts'
export { type MapTiles, pagePolicy, readMaps } from './maps.ts'
export type { Ai, Answer, Ask } from './rules/asks.ts'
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
export const createTables = (settings: Settings) => tablesOn(DatabaseLayer.layerFrom(settings.database), settings)
/** The same with a database of effects beside that of promises. Both are the same one. */
export function tablesOn(database: Layer.Layer<DatabaseLayer>, settings: Settings) {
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
        // Above the database, because old code that watches changes asks for it in work that goes on beside the requests.
        Layer.provideMerge(GoingOn.layer),
        Layer.provideMerge(
          Layer.mergeAll(
            ...([database, layerFrom(people)] as const),
            settings.clock === undefined ? Time.layer : timeBy(settings.clock),
          ),
        ),
        Layer.provideMerge(Layer.succeed(References.LogToStderr, true)),
      ),
    ),
    old = oldCore(first, fileLimits),
    going = new Going(),
    automation = new Automation({ db, ...old, people, clock, going }, sendTo, mail)
  const runtime = ManagedRuntime.make(
    AiFields.layer({ ai, aDay: aiPerDay, credits: aiCredits }).pipe(
      Layer.provideMerge(Rooms.layer({ checkEvery })),
      Layer.provideMerge(Syncs.layer),
      Layer.provideMerge(ViewLinks.layer({ key: secret, origin: home, maps })),
      Layer.provideMerge(Forms.layer),
      Layer.provideMerge(automationFrom(automation)),
      Layer.provideMerge(Layer.effectContext(first.contextEffect)),
    ),
  )
  // All of it is there before the first request.
  const { crowd, files, bases } = oldCore(runtime, fileLimits),
    inbox = promised(runtime, Inbox, { sendsMail: mail !== undefined }),
    rooms = oldRooms(runtime)
  void runtime.runPromise(Effect.void)
  const forms = oldForms(runtime, files.limits),
    links = oldLinks(runtime, files),
    syncs = promised(runtime, Syncs, {}),
    aiFields = promised(runtime, AiFields, {})
  return {
    app: createApp({
      people,
      crowd,
      bases,
      going,
      rooms,
      automation,
      inbox,
      forms,
      aiFields,
      links,
      syncs,
      mostInFile: files.limits.file,
      proxies,
      maps,
      origin: home,
    }),
    /** Lets what is going on come to an end, closes the database, and waits until Agent Access has heard of it all. */
    close: async (): Promise<void> => {
      automation.close()
      await going.over(longestEnd)
      await runtime.dispose()
      await first.dispose()
      await db.close()
      await people.recorded()
    },
  }
}
