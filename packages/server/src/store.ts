import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite'

/** Databases of earlier versions had accounts of their own, and nobody in them is anybody here. */
const first = 12
/** Each step runs once, in order. Add a step at the end; never change one that has been released. */
export const steps = [
  // People are known elsewhere. A base without an organization belongs to one person alone, and `publicly` is what its
  // organization allows. The crowd is who can open a base as last heard, and without a role who could once.
  `CREATE TABLE bases (id TEXT PRIMARY KEY, organization TEXT, publicly INTEGER NOT NULL DEFAULT 1, title TEXT NOT NULL, revision INTEGER NOT NULL, snapshot BLOB NOT NULL, snapshot_at INTEGER NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, deleted TEXT) STRICT;
   CREATE TABLE shares (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, principal TEXT NOT NULL, role TEXT NOT NULL, PRIMARY KEY (base, principal)) STRICT;
   CREATE INDEX shares_principal ON shares (principal);
   CREATE TABLE crowd (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, person TEXT NOT NULL, name TEXT NOT NULL, role TEXT, PRIMARY KEY (base, person)) STRICT, WITHOUT ROWID;
   CREATE TABLE changes (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, revision INTEGER NOT NULL, id TEXT NOT NULL UNIQUE, change_id TEXT NOT NULL, by TEXT NOT NULL, content TEXT NOT NULL, PRIMARY KEY (base, revision), UNIQUE (base, by, change_id)) STRICT;`,
  // Which changes to read for one record, and what each of them deleted. Trail fills these in from the changes.
  `CREATE TABLE touches (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, id TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY (base, id, revision)) STRICT, WITHOUT ROWID;
   CREATE TABLE gone (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, place TEXT NOT NULL, revision INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (base, place)) STRICT, WITHOUT ROWID;
   CREATE INDEX gone_at ON gone (base, at);
   CREATE TABLE trails (base TEXT PRIMARY KEY REFERENCES bases ON DELETE CASCADE, revision INTEGER NOT NULL) STRICT;`,
  // Files. Those with the same content share it, so a copy of a base takes no more room. Who added one is noted, because
  // until it is in a record only they can read it if not all of the base is theirs to see.
  `CREATE TABLE contents (hash TEXT PRIMARY KEY, content BLOB NOT NULL) STRICT;
   CREATE TABLE files (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, id TEXT NOT NULL, about TEXT NOT NULL, size INTEGER NOT NULL, hash TEXT NOT NULL REFERENCES contents, added TEXT NOT NULL, used INTEGER NOT NULL, person TEXT, PRIMARY KEY (base, id)) STRICT;
   CREATE INDEX files_hash ON files (hash);`,
  // Workflows: what a run did, sends that wait for their turn, when schedules run next, and secrets that never enter a base.
  `CREATE TABLE runs (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, at TEXT NOT NULL, workflow TEXT NOT NULL, records INTEGER NOT NULL, problem TEXT, id TEXT, took INTEGER, steps TEXT) STRICT;
   CREATE INDEX runs_base ON runs (base, at);
   CREATE INDEX runs_id ON runs (id);
   CREATE TABLE sends (id TEXT PRIMARY KEY, base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, workflow TEXT NOT NULL, run TEXT NOT NULL, step INTEGER NOT NULL, request TEXT NOT NULL, tries INTEGER NOT NULL, next INTEGER NOT NULL) STRICT;
   CREATE INDEX sends_base ON sends (base, next);
   CREATE INDEX sends_run ON sends (run);
   CREATE TABLE schedules (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, workflow TEXT NOT NULL, plan TEXT NOT NULL, next INTEGER, PRIMARY KEY (base, workflow)) STRICT;
   CREATE INDEX schedules_next ON schedules (next);
   CREATE TABLE webhooks (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, workflow TEXT NOT NULL, secret TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY (base, workflow)) STRICT;
   CREATE TABLE secret_headers (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, host TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (base, host, name)) STRICT;
   CREATE TABLE connections (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, name TEXT NOT NULL COLLATE NOCASE, app TEXT NOT NULL, kept TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY (base, name)) STRICT;
   CREATE TABLE mail_days (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, day TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (base, day)) STRICT;
   CREATE TABLE script_runs (id TEXT PRIMARY KEY, base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, due TEXT NOT NULL, started INTEGER NOT NULL, tries INTEGER NOT NULL) STRICT;
   CREATE INDEX script_runs_base ON script_runs (base);`,
  // Who hears about changes, and what waits to be sent there.
  `CREATE TABLE change_hooks (id TEXT PRIMARY KEY, base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, address TEXT NOT NULL, wanted TEXT NOT NULL, secret TEXT NOT NULL, person TEXT NOT NULL, created TEXT NOT NULL, stopped TEXT) STRICT;
   CREATE INDEX change_hooks_base ON change_hooks (base);
   CREATE TABLE reports (id TEXT PRIMARY KEY, hook TEXT NOT NULL REFERENCES change_hooks ON DELETE CASCADE, turn INTEGER NOT NULL, body TEXT NOT NULL, tries INTEGER NOT NULL, next INTEGER NOT NULL, problem TEXT) STRICT;
   CREATE UNIQUE INDEX reports_hook ON reports (hook, turn);`,
  // What people are told, what they want to be told, and the records they watch or have stopped watching.
  `CREATE TABLE notifications (id TEXT PRIMARY KEY, person TEXT NOT NULL, base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, kind TEXT NOT NULL, tbl TEXT NOT NULL, record TEXT NOT NULL, comment TEXT, who TEXT NOT NULL, fields TEXT NOT NULL, more INTEGER NOT NULL, since INTEGER NOT NULL, at INTEGER NOT NULL, read INTEGER NOT NULL, mail TEXT NOT NULL) STRICT;
   CREATE INDEX notifications_person ON notifications (person, at);
   CREATE INDEX notifications_mail ON notifications (person) WHERE mail = 'waits' AND read = 0;
   CREATE TABLE notification_settings (person TEXT PRIMARY KEY, off TEXT NOT NULL, email INTEGER NOT NULL) STRICT;
   CREATE TABLE watches (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, tbl TEXT NOT NULL, record TEXT NOT NULL, person TEXT NOT NULL, watching INTEGER NOT NULL, PRIMARY KEY (base, tbl, record, person)) STRICT, WITHOUT ROWID;`,
  // Passwords of forms, as hashes, and which files came in through which question of a form.
  `CREATE TABLE form_passwords (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, form TEXT NOT NULL, hash TEXT NOT NULL, changed TEXT NOT NULL, PRIMARY KEY (base, form)) STRICT;
   CREATE TABLE form_files (base TEXT NOT NULL, file TEXT NOT NULL, form TEXT NOT NULL, field TEXT NOT NULL, PRIMARY KEY (base, file), FOREIGN KEY (base, file) REFERENCES files (base, id) ON DELETE CASCADE) STRICT;`,
  // Records that wait for AI, or where it failed if there is no next time, and how often each base asked it on a day.
  `CREATE TABLE ai_asks (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, table_id TEXT NOT NULL, field TEXT NOT NULL, record TEXT NOT NULL, turn TEXT NOT NULL, by TEXT NOT NULL, name TEXT NOT NULL, by_hand INTEGER NOT NULL, quiet INTEGER NOT NULL, tries INTEGER NOT NULL, next INTEGER, problem TEXT, PRIMARY KEY (base, table_id, field, record)) STRICT;
   CREATE INDEX ai_asks_next ON ai_asks (next);
   CREATE TABLE ai_days (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, day TEXT NOT NULL, asked INTEGER NOT NULL, PRIMARY KEY (base, day)) STRICT;`,
  // Links that show one view to anybody, and what fills tables from elsewhere.
  `CREATE TABLE view_links (id TEXT PRIMARY KEY, base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, in_table TEXT NOT NULL, view TEXT NOT NULL, print TEXT NOT NULL UNIQUE, turn INTEGER NOT NULL, person TEXT NOT NULL, created TEXT NOT NULL, ends INTEGER, password TEXT, csv INTEGER NOT NULL) STRICT;
   CREATE INDEX view_links_base ON view_links (base);
   CREATE TABLE syncs (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, in_table TEXT NOT NULL, person TEXT NOT NULL, source TEXT NOT NULL, source_base TEXT, next INTEGER, updated TEXT, problem TEXT, PRIMARY KEY (base, in_table)) STRICT;
   CREATE INDEX syncs_next ON syncs (next);
   CREATE INDEX syncs_source ON syncs (source_base);`,
  `CREATE TABLE edit_receipts (base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE, actor TEXT NOT NULL,
   connection TEXT NOT NULL, intent TEXT NOT NULL, fingerprint TEXT NOT NULL, revision INTEGER NOT NULL,
   PRIMARY KEY(base,actor,connection,intent)) STRICT;
   CREATE TABLE edit_outcomes (sequence INTEGER PRIMARY KEY, base TEXT NOT NULL REFERENCES bases ON DELETE CASCADE,
   revision INTEGER NOT NULL, actor TEXT NOT NULL, via TEXT NOT NULL, connection TEXT, trace TEXT, at TEXT NOT NULL,
   UNIQUE(base,revision)) STRICT;`,
  `ALTER TABLE edit_outcomes ADD COLUMN event TEXT;
   ALTER TABLE edit_outcomes ADD COLUMN organization TEXT;
   ALTER TABLE edit_outcomes ADD COLUMN lease TEXT;
   ALTER TABLE edit_outcomes ADD COLUMN due INTEGER DEFAULT 0;
   ALTER TABLE edit_outcomes ADD COLUMN tries INTEGER NOT NULL DEFAULT 0;
   CREATE UNIQUE INDEX outcome_id ON edit_outcomes(event);
   CREATE INDEX outcome_due ON edit_outcomes(due,sequence) WHERE organization IS NOT NULL;
   CREATE INDEX outcome_lease ON edit_outcomes(lease) WHERE lease IS NOT NULL;`,
  // Agent Access keeps what agents did. Nothing here reads this any more.
  'DROP TABLE edit_outcomes;',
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
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON')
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
    const at = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0)
    if (at > 0 && at < first)
      throw new Error('This database is from an earlier version, which had accounts of its own. Use a new file')
    const done = at === 0 ? 0 : at - first + 1
    if (done > steps.length) throw new Error('This database was written by a newer version of Agent Tables')
    for (const step of steps.slice(done)) db.exec(step)
    db.exec(`PRAGMA user_version = ${first + steps.length - 1}`)
  })
  return {
    all: (sql, ...values) => db.prepare(sql).all(...values),
    one: (sql, ...values) => db.prepare(sql).get(...values),
    run: (sql, ...values) => Number(db.prepare(sql).run(...values).changes),
    together,
    close: () => db.close(),
  }
}
