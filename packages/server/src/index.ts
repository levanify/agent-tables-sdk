import { Automation } from './automation.ts'
import { Bases } from './bases.ts'
import { createApp } from './http.ts'
import { Rooms } from './live.ts'
import { People } from './people.ts'
import { openStore } from './store.ts'

export interface Settings {
  /** The SQLite file, or ":memory:". */
  readonly database: string
  /** The address people open. Changes from pages at any other address are refused. */
  readonly origin: string
  /** Hosts that workflows may post records to, such as "hooks.example.com". None if left out. */
  readonly sendTo?: readonly string[]
}
export function createTables({ database, origin, sendTo = [] }: Settings) {
  const store = openStore(database),
    people = new People(store),
    bases = new Bases(store),
    automation = new Automation(store, bases, sendTo),
    rooms = new Rooms(bases)
  return { app: createApp({ people, bases, rooms, automation, origin: new URL(origin).origin }), close: store.close }
}
