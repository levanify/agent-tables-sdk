import { AiFields } from './ai.ts'
import type { Ai } from './asks.ts'
import { Automation } from './automation.ts'
import { Bases } from './bases.ts'
import { type Clock, realClock } from './clock.ts'
import { type FileLimits, Files } from './files.ts'
import { createApp } from './http.ts'
import { Rooms } from './live.ts'
import { People } from './people.ts'
import { openStore } from './store.ts'

export type { Ai, Answer, Ask } from './asks.ts'
export { type ClaudeSettings, claude, usualModel } from './claude.ts'

export interface Settings {
  /** The SQLite file, or ":memory:". */
  readonly database: string
  /** The address people open. Changes from pages at any other address are refused. */
  readonly origin: string
  /** Hosts that workflows may post records to, such as "hooks.example.com". None if left out. */
  readonly sendTo?: readonly string[]
  /** How many bytes one file, and all files of one base, may take. 25 MB and 1 GB if left out. */
  readonly fileLimits?: FileLimits
  /** What writes AI fields, such as `claude({ key })`. Without it, everything else works. */
  readonly ai?: Ai | undefined
  /** How many records AI may write for one base on one day. 1,000 if left out. */
  readonly aiPerDay?: number | undefined
  /** For tests, so that nobody has to wait for a schedule. */
  readonly clock?: Clock
}
export function createTables({ database, origin, sendTo = [], fileLimits, ai, aiPerDay, clock = realClock }: Settings) {
  const store = openStore(database),
    people = new People(store),
    files = new Files(store, fileLimits),
    bases = new Bases(store, files),
    automation = new Automation(store, bases, sendTo, clock),
    rooms = new Rooms(bases),
    aiFields = new AiFields({ store, bases, clock, tell: (base) => rooms.tell(base, { kind: 'ai' }) }, ai, aiPerDay)
  return {
    app: createApp({
      people,
      bases,
      rooms,
      automation,
      aiFields,
      mostInFile: files.limits.file,
      origin: new URL(origin).origin,
    }),
    close: () => {
      automation.close()
      aiFields.close()
      store.close()
    },
  }
}
