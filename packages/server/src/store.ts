/** The only place that opens the database. */
import { type Database, openDatabase } from '@agent-kit/database'
import { upgrade } from './data/old-tables.ts'
import { steps, tables } from './data/tables.ts'

export type { Database } from '@agent-kit/database'

/** Where the data is, and where it was before. */
export interface StoreSettings {
  /** `postgres://...`, a folder, `memory:`, or the SQLite file of an earlier version, which moves by itself. */
  readonly url: string
  /** Most connections to a server at once. 5 if left out. */
  readonly pool?: number | undefined
  /** Fills a new, empty database on a server from the file of an earlier version. */
  readonly sqliteFile?: string | undefined
}
/** Opens the database, and brings it up to date first. */
export const openStore = ({ url, pool, sqliteFile }: StoreSettings): Promise<Database> =>
  openDatabase({
    ...{ url, pool, name: 'tables', migrations: steps },
    sqlite: { upgrade, tables, file: sqliteFile },
  })
