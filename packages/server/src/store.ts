/** The only place that opens the database. */
import type { DatabaseSync } from 'node:sqlite'
import { type Database, openDatabase } from '@agent-kit/database'
import { firstOldStep, oldSteps } from './data/old-tables.ts'
import { mostInPart, steps, tables } from './data/tables.ts'
import { remember } from './services/given-database.ts'

export type { Database } from '@agent-kit/database'

/** Brings a copy of a file from before 0.10 to the last version that used SQLite, and its names to those of today. */
function upgrade(db: DatabaseSync): void {
  const at = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0)
  if (at > 0 && at < firstOldStep)
    throw new Error('This database is from an earlier version, which had accounts of its own. Use a new file')
  const done = at === 0 ? 0 : at - firstOldStep + 1
  if (done > oldSteps.length) throw new Error('This database was written by a newer version of Agent Tables')
  db.exec('BEGIN')
  for (const step of oldSteps.slice(done)) db.exec(step)
  db.exec(`ALTER TABLE files RENAME TO base_files;
    ALTER TABLE contents RENAME TO files;
    ALTER TABLE files RENAME COLUMN hash TO key;
    ALTER TABLE files RENAME COLUMN content TO bytes;
    ALTER TABLE files ADD COLUMN size INTEGER;
    UPDATE files SET size = length(bytes);
    CREATE TABLE snapshots (base TEXT NOT NULL, part INTEGER NOT NULL, revision INTEGER NOT NULL, bytes BLOB NOT NULL);
    WITH RECURSIVE parts (base, part) AS (
      SELECT id, 0 FROM bases
      UNION ALL SELECT base, part + 1 FROM parts JOIN bases ON id = base
      WHERE (part + 1) * ${mostInPart} < length(snapshot)
    )
    INSERT INTO snapshots SELECT base, part, snapshot_at, substr(snapshot, part * ${mostInPart} + 1, ${mostInPart})
    FROM parts JOIN bases ON id = base;
    ALTER TABLE bases DROP COLUMN snapshot;
    ALTER TABLE bases DROP COLUMN snapshot_at;
    COMMIT`)
}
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
  }).then(remember)
