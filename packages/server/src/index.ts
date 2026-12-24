import { AiFields } from './ai.ts'
import type { Ai } from './asks.ts'
import { Automation } from './automation.ts'
import { Bases } from './bases.ts'
import { type Clock, realClock } from './clock.ts'
import { type FileLimits, Files } from './files.ts'
import { Forms } from './forms.ts'
import { createApp } from './http.ts'
import { Inbox } from './inbox.ts'
import { Rooms } from './live.ts'
import type { Mail } from './mail.ts'
import type { MapTiles } from './maps.ts'
import { People } from './people.ts'
import { openStore } from './store.ts'
import { Syncs } from './syncs.ts'
import { newToken } from './tokens.ts'
import { ViewLinks } from './view-links.ts'

export type { Ai, Answer, Ask } from './asks.ts'
export { type ClaudeSettings, claude, usualModel } from './claude.ts'
export { mayBeFramed } from './framing.ts'
export { type Mail, smtpMail } from './mail.ts'
export { type MapTiles, pagePolicy, readMaps } from './maps.ts'

export interface Settings {
  /** The SQLite file, or ":memory:". */
  readonly database: string
  /** The address people open. Changes from pages at any other address are refused. */
  readonly origin: string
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
  /** Pictures for maps, from `readMaps`. If left out, maps draw land and borders that come with the app. */
  readonly maps?: MapTiles | undefined
  /** For tests, so that nobody has to wait for a schedule. */
  readonly clock?: Clock
}
export function createTables(settings: Settings) {
  const {
    database,
    origin,
    sendTo = [],
    fileLimits,
    mail,
    proxies = 0,
    ai,
    aiPerDay,
    maps,
    secret = newToken(),
    clock = realClock,
  } = settings
  const store = openStore(database),
    people = new People(store, clock),
    files = new Files(store, fileLimits),
    bases = new Bases(store, files),
    // Before the workflows, so that what sets one off is told before what it does.
    inbox = new Inbox(store, bases, clock, new URL(origin).origin, mail),
    automation = new Automation(store, bases, sendTo, clock, mail),
    forms = new Forms(store, bases, files, automation, clock),
    links = new ViewLinks({ store, bases, files, clock }, { key: secret, origin: new URL(origin).origin, maps }),
    syncs = new Syncs({ store, bases, people, files, clock }, (base, url) => automation.readFrom(base, url)),
    rooms = new Rooms(bases, inbox),
    aiFields = new AiFields({ store, bases, clock, tell: (base) => rooms.tell(base, { kind: 'ai' }) }, ai, aiPerDay)
  return {
    app: createApp({
      people,
      bases,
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
      origin: new URL(origin).origin,
    }),
    close: () => {
      inbox.close()
      forms.close()
      syncs.close()
      automation.close()
      aiFields.close()
      store.close()
    },
  }
}
