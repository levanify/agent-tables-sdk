import { Automation } from './automation.ts'
import { Bases } from './bases.ts'
import { type Clock, realClock } from './clock.ts'
import { type FileLimits, Files } from './files.ts'
import { createApp } from './http.ts'
import { Rooms } from './live.ts'
import type { Mail } from './mail.ts'
import { People } from './people.ts'
import { openStore } from './store.ts'

export { type Mail, smtpMail } from './mail.ts'

export interface Settings {
  /** The SQLite file, or ":memory:". */
  readonly database: string
  /** The address people open. Changes from pages at any other address are refused. */
  readonly origin: string
  /** Hosts that workflows may post records to, such as "hooks.example.com". None if left out. */
  readonly sendTo?: readonly string[]
  /** Sends the emails of workflows, such as `smtpMail` does. Without it, there are none. */
  readonly mail?: Mail | undefined
  /** How many bytes one file, and all files of one base, may take. 25 MB and 1 GB if left out. */
  readonly fileLimits?: FileLimits
  /** For tests, so that nobody has to wait for a schedule. */
  readonly clock?: Clock
}
export function createTables({ database, origin, sendTo = [], mail, fileLimits, clock = realClock }: Settings) {
  const store = openStore(database),
    people = new People(store),
    files = new Files(store, fileLimits),
    bases = new Bases(store, files),
    automation = new Automation(store, bases, sendTo, clock, mail),
    rooms = new Rooms(bases)
  return {
    app: createApp({ people, bases, rooms, automation, mostInFile: files.limits.file, origin: new URL(origin).origin }),
    close: () => {
      automation.close()
      store.close()
    },
  }
}
