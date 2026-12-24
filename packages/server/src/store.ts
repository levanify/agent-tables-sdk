import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite'

/** Each step runs once, in order. Add a step at the end; never change one that has been released. */
const steps = [
  `CREATE TABLE people (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password TEXT NOT NULL, created TEXT NOT NULL) STRICT;
   CREATE TABLE sessions (token TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, expires INTEGER NOT NULL) STRICT;
   CREATE TABLE keys (id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, name TEXT NOT NULL, edits INTEGER NOT NULL, created TEXT NOT NULL, used TEXT) STRICT;
   CREATE TABLE bases (id TEXT PRIMARY KEY, title TEXT NOT NULL, revision INTEGER NOT NULL, snapshot BLOB NOT NULL, snapshot_at INTEGER NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, deleted TEXT) STRICT;
   CREATE TABLE members (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, role TEXT NOT NULL, PRIMARY KEY (base, person)) STRICT;
   CREATE INDEX members_person ON members (person);
   CREATE TABLE invites (token TEXT PRIMARY KEY, email TEXT NOT NULL, base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, role TEXT NOT NULL, expires INTEGER NOT NULL, UNIQUE (email, base)) STRICT;
   CREATE TABLE runs (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, at TEXT NOT NULL, workflow TEXT NOT NULL, records INTEGER NOT NULL, problem TEXT) STRICT;
   CREATE INDEX runs_base ON runs (base, at);
   CREATE TABLE changes (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, revision INTEGER NOT NULL, id TEXT NOT NULL UNIQUE, change_id TEXT NOT NULL, by TEXT NOT NULL, content TEXT NOT NULL, PRIMARY KEY (base, revision), UNIQUE (base, by, change_id)) STRICT;`,
]

type Row = Record<string, SQLOutputValue>
export interface Store {
  readonly all: (sql: string, ...values: readonly SQLInputValue[]) => readonly Row[]
  readonly one: (sql: string, ...values: readonly SQLInputValue[]) => Row | undefined
  /** Gives the number of rows that changed. */
  readonly run: (sql: string, ...values: readonly SQLInputValue[]) => number
  /** Everything in it happens, or nothing. */
  readonly together: <T>(work: () => T) => T
  readonly close: () => void
}

export function openStore(path: string): Store {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000')
  const together = <T>(work: () => T): T => {
    if (db.isTransaction) return work()
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      db.exec('COMMIT')
      return result
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
  }
  together(() => {
    const at = Number(db.prepare('PRAGMA user_version').get()?.['user_version'] ?? 0)
    if (at > steps.length) throw new Error('This database was written by a newer version of Agent Tables')
    for (const step of steps.slice(at)) db.exec(step)
    db.exec(`PRAGMA user_version = ${steps.length}`)
  })
  return {
    all: (sql, ...values) => db.prepare(sql).all(...values),
    one: (sql, ...values) => db.prepare(sql).get(...values),
    run: (sql, ...values) => Number(db.prepare(sql).run(...values).changes),
    together,
    close: () => db.close(),
  }
}
