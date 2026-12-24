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
  // Files. Those with the same content share it, so a copy of a base takes no more room.
  `CREATE TABLE contents (hash TEXT PRIMARY KEY, content BLOB NOT NULL) STRICT;
   CREATE TABLE files (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, id TEXT NOT NULL, about TEXT NOT NULL, size INTEGER NOT NULL, hash TEXT NOT NULL REFERENCES contents, added TEXT NOT NULL, used INTEGER NOT NULL, PRIMARY KEY (base, id)) STRICT;
   CREATE INDEX files_hash ON files (hash);`,
  // What a run did, sends that wait for their turn, when schedules run next, and secrets that never enter a base.
  `ALTER TABLE runs ADD COLUMN id TEXT;
   ALTER TABLE runs ADD COLUMN took INTEGER;
   ALTER TABLE runs ADD COLUMN steps TEXT;
   CREATE INDEX runs_id ON runs (id);
   CREATE TABLE sends (id TEXT PRIMARY KEY, base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, workflow TEXT NOT NULL, run TEXT NOT NULL, step INTEGER NOT NULL, request TEXT NOT NULL, tries INTEGER NOT NULL, next INTEGER NOT NULL) STRICT;
   CREATE INDEX sends_base ON sends (base, next);
   CREATE INDEX sends_run ON sends (run);
   CREATE TABLE schedules (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, workflow TEXT NOT NULL, plan TEXT NOT NULL, next INTEGER, PRIMARY KEY (base, workflow)) STRICT;
   CREATE INDEX schedules_next ON schedules (next);
   CREATE TABLE webhooks (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, workflow TEXT NOT NULL, secret TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY (base, workflow)) STRICT;
   CREATE TABLE secret_headers (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, host TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (base, host, name)) STRICT;`,
  // People who have left a base. Its records can still name them.
  'CREATE TABLE left_people (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, PRIMARY KEY (base, person)) STRICT;',
  // Which changes to read for one record, and what each of them deleted. Trail fills these in from the changes.
  `CREATE TABLE touches (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, id TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY (base, id, revision)) STRICT, WITHOUT ROWID;
   CREATE TABLE gone (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, place TEXT NOT NULL, revision INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (base, place)) STRICT, WITHOUT ROWID;
   CREATE INDEX gone_at ON gone (base, at);
   CREATE TABLE trails (base TEXT PRIMARY KEY REFERENCES bases ON DELETE CASCADE, revision INTEGER NOT NULL) STRICT;`,
  // What people are told, what they want to be told, and the records they watch or have stopped watching.
  `CREATE TABLE notifications (id TEXT PRIMARY KEY, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, kind TEXT NOT NULL, tbl TEXT NOT NULL, record TEXT NOT NULL, comment TEXT, who TEXT NOT NULL, fields TEXT NOT NULL, more INTEGER NOT NULL, since INTEGER NOT NULL, at INTEGER NOT NULL, read INTEGER NOT NULL, mail TEXT NOT NULL) STRICT;
   CREATE INDEX notifications_person ON notifications (person, at);
   CREATE INDEX notifications_mail ON notifications (person) WHERE mail = 'waits' AND read = 0;
   CREATE TABLE notification_settings (person TEXT PRIMARY KEY REFERENCES people ON DELETE CASCADE, off TEXT NOT NULL, email INTEGER NOT NULL) STRICT;
   CREATE TABLE watches (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, tbl TEXT NOT NULL, record TEXT NOT NULL, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, watching INTEGER NOT NULL, PRIMARY KEY (base, tbl, record, person)) STRICT, WITHOUT ROWID;`,
  // Passwords of forms, as hashes, and which files came in through which question of a form.
  `CREATE TABLE form_passwords (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, form TEXT NOT NULL, hash TEXT NOT NULL, changed TEXT NOT NULL, PRIMARY KEY (base, form)) STRICT;
   CREATE TABLE form_files (base TEXT NOT NULL, file TEXT NOT NULL, form TEXT NOT NULL, field TEXT NOT NULL, PRIMARY KEY (base, file), FOREIGN KEY (base, file) REFERENCES files (base, id) ON DELETE CASCADE) STRICT;`,
  // Records that wait for AI, or where it failed if there is no next time, and how often each base asked it on a day.
  `CREATE TABLE ai_asks (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, table_id TEXT NOT NULL, field TEXT NOT NULL, record TEXT NOT NULL, turn TEXT NOT NULL, by TEXT NOT NULL, name TEXT NOT NULL, by_hand INTEGER NOT NULL, quiet INTEGER NOT NULL, tries INTEGER NOT NULL, next INTEGER, problem TEXT, PRIMARY KEY (base, table_id, field, record)) STRICT;
   CREATE INDEX ai_asks_next ON ai_asks (next);
   CREATE TABLE ai_days (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, day TEXT NOT NULL, asked INTEGER NOT NULL, PRIMARY KEY (base, day)) STRICT;`,
  // Connections to other services, emails of a day, runs that wait for a script, and who hears about changes.
  `CREATE TABLE connections (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, name TEXT NOT NULL COLLATE NOCASE, app TEXT NOT NULL, kept TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY (base, name)) STRICT;
   CREATE TABLE mail_days (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, day TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (base, day)) STRICT;
   CREATE TABLE script_runs (id TEXT PRIMARY KEY, base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, due TEXT NOT NULL, started INTEGER NOT NULL, tries INTEGER NOT NULL) STRICT;
   CREATE INDEX script_runs_base ON script_runs (base);
   CREATE TABLE change_hooks (id TEXT PRIMARY KEY, base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, address TEXT NOT NULL, wanted TEXT NOT NULL, secret TEXT NOT NULL, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, created TEXT NOT NULL, stopped TEXT) STRICT;
   CREATE INDEX change_hooks_base ON change_hooks (base);
   CREATE TABLE reports (id TEXT PRIMARY KEY, hook TEXT NOT NULL REFERENCES change_hooks ON DELETE CASCADE, turn INTEGER NOT NULL, body TEXT NOT NULL, tries INTEGER NOT NULL, next INTEGER NOT NULL, problem TEXT) STRICT;
   CREATE UNIQUE INDEX reports_hook ON reports (hook, turn);`,
  // Links that show one view to anybody, and what fills tables from elsewhere.
  `CREATE TABLE view_links (id TEXT PRIMARY KEY, base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, in_table TEXT NOT NULL, view TEXT NOT NULL, print TEXT NOT NULL UNIQUE, turn INTEGER NOT NULL, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, created TEXT NOT NULL, ends INTEGER, password TEXT, csv INTEGER NOT NULL) STRICT;
   CREATE INDEX view_links_base ON view_links (base);
   CREATE TABLE syncs (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, in_table TEXT NOT NULL, person TEXT NOT NULL REFERENCES people ON DELETE CASCADE, source TEXT NOT NULL, source_base TEXT, next INTEGER, updated TEXT, problem TEXT, PRIMARY KEY (base, in_table)) STRICT;
   CREATE INDEX syncs_next ON syncs (next);
   CREATE INDEX syncs_source ON syncs (source_base);`,
  // Who added a file. Until it is in a record, only they can read it if not all of the base is theirs to see.
  'ALTER TABLE files ADD COLUMN person TEXT;',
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
