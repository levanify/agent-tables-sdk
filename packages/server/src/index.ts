import { Automation } from './automation.ts'
import { Bases } from './bases.ts'
import { type Clock, realClock } from './clock.ts'
import { type FileLimits, Files } from './files.ts'
import { createApp } from './http.ts'
import { Rooms } from './live.ts'
import type { MapTiles } from './maps.ts'
import { People } from './people.ts'
import { openStore } from './store.ts'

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
  /** Pictures for maps, from `readMaps`. If left out, maps draw land and borders that come with the app. */
  readonly maps?: MapTiles | undefined
  /** For tests, so that nobody has to wait for a schedule. */
  readonly clock?: Clock
}
export function createTables({ database, origin, sendTo = [], fileLimits, maps, clock = realClock }: Settings) {
  const store = openStore(database),
    people = new People(store),
    files = new Files(store, fileLimits),
    bases = new Bases(store, files),
    automation = new Automation(store, bases, sendTo, clock),
    rooms = new Rooms(bases)
  return {
    app: createApp({
      people,
      bases,
      rooms,
      automation,
      mostInFile: files.limits.file,
      maps,
      origin: new URL(origin).origin,
    }),
    close: () => {
      automation.close()
      store.close()
    },
  }
}
