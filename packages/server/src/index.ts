import { Automation } from './automation.ts'
import { Bases } from './bases.ts'
import { type Clock, realClock } from './clock.ts'
import { type FileLimits, Files } from './files.ts'
import { mayBeFramed } from './framing.ts'
import { createApp } from './http.ts'
import { Rooms } from './live.ts'
import { People } from './people.ts'
import { openStore } from './store.ts'
import { Syncs } from './syncs.ts'
import { newToken } from './tokens.ts'
import { ViewLinks } from './view-links.ts'

export { mayBeFramed }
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
   * What addresses of shared views are made with. Keep it outside the database, and keep it the same: with another
   * one, links still work, but an address can no longer be copied again. A new one each time if left out.
   */
  readonly secret?: string
  /** For tests, so that nobody has to wait for a schedule. */
  readonly clock?: Clock
}
export function createTables({
  database,
  origin,
  sendTo = [],
  fileLimits,
  secret = newToken(),
  clock = realClock,
}: Settings) {
  const store = openStore(database),
    people = new People(store),
    files = new Files(store, fileLimits),
    bases = new Bases(store, files),
    automation = new Automation(store, bases, sendTo, clock),
    rooms = new Rooms(bases),
    links = new ViewLinks({ store, bases, files, clock }, secret, new URL(origin).origin),
    syncs = new Syncs({ store, bases, people, files, clock }, (base, url) => automation.readFrom(base, url))
  return {
    app: createApp({
      people,
      bases,
      rooms,
      automation,
      links,
      syncs,
      mostInFile: files.limits.file,
      origin: new URL(origin).origin,
    }),
    close: () => {
      syncs.close()
      automation.close()
      store.close()
    },
  }
}
