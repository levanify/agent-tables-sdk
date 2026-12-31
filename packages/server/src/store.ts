/** What is stored, and the only place that opens the database. */
import type { DatabaseSync } from 'node:sqlite'
import { type Database, FILES_STEP, openDatabase } from '@agent-kit/database'

export type { Database } from '@agent-kit/database'

/**
 * Each step runs once, in order. Add a step at the end; never change one that has been released.
 *
 * Text that is sorted has the collation "C", which is the order of its bytes on every server. Tables whose rows are
 * read in the order in which they came have a `nr`. Times are text as in `toISOString`, or milliseconds.
 */
export const steps = [
  `${FILES_STEP}
-- A base without an organization belongs to one person alone, and publicly is what its organization allows.
CREATE TABLE bases (
  id text PRIMARY KEY, organization text, publicly boolean NOT NULL DEFAULT true, title text NOT NULL,
  revision integer NOT NULL, created text NOT NULL, updated text COLLATE "C" NOT NULL, deleted text COLLATE "C"
);
-- All of a base as it was at a revision, in parts, because a database takes many times the memory of what one row holds.
-- Opening it plays the changes since then again.
CREATE TABLE snapshots (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, part integer NOT NULL, revision integer NOT NULL,
  bytes bytea NOT NULL, PRIMARY KEY (base, part)
);
CREATE TABLE shares (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, principal text NOT NULL, role text NOT NULL,
  PRIMARY KEY (base, principal)
);
CREATE INDEX shares_principal ON shares (principal);
-- Who can open a base as last heard, and without a role who could once.
CREATE TABLE crowd (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, person text COLLATE "C" NOT NULL,
  name text COLLATE "C" NOT NULL, role text, PRIMARY KEY (base, person)
);
CREATE TABLE changes (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, revision integer NOT NULL, id text NOT NULL UNIQUE,
  change_id text NOT NULL, by text NOT NULL, content text NOT NULL,
  PRIMARY KEY (base, revision), UNIQUE (base, by, change_id)
);
CREATE TABLE edit_receipts (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, actor text NOT NULL, connection text NOT NULL,
  intent text NOT NULL, fingerprint text NOT NULL, revision integer NOT NULL,
  PRIMARY KEY (base, actor, connection, intent)
);
-- Which changes to read for one record, and what each of them deleted. Trail fills these in from the changes.
CREATE TABLE touches (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, id text NOT NULL, revision integer NOT NULL,
  PRIMARY KEY (base, id, revision)
);
CREATE TABLE gone (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, place text COLLATE "C" NOT NULL, revision integer NOT NULL,
  at text COLLATE "C" NOT NULL, PRIMARY KEY (base, place)
);
CREATE INDEX gone_at ON gone (base, at);
CREATE TABLE trails (base text PRIMARY KEY REFERENCES bases ON DELETE CASCADE, revision integer NOT NULL);
-- Files of bases. Their contents are in files, by hash: those with the same content share it, so a copy of a base
-- takes no more room. Until one is in a record, only who added it can read it if not all of the base is theirs to see.
CREATE TABLE base_files (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, id text NOT NULL, about text NOT NULL, size bigint NOT NULL,
  hash text NOT NULL REFERENCES files, added text COLLATE "C" NOT NULL, used boolean NOT NULL, person text,
  PRIMARY KEY (base, id)
);
CREATE INDEX base_files_hash ON base_files (hash);
CREATE INDEX base_files_waiting ON base_files (added) WHERE NOT used;
-- Which files came in through which question of a form, and passwords of forms, as hashes.
CREATE TABLE form_files (
  base text NOT NULL, file text NOT NULL, form text NOT NULL, field text NOT NULL, PRIMARY KEY (base, file),
  FOREIGN KEY (base, file) REFERENCES base_files (base, id) ON DELETE CASCADE
);
CREATE TABLE form_passwords (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, form text NOT NULL, hash text NOT NULL,
  changed text NOT NULL, PRIMARY KEY (base, form)
);
-- Workflows: what a run did, sends that wait for their turn, when schedules run next, and secrets that never enter a
-- base.
CREATE TABLE runs (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, at text NOT NULL, workflow text NOT NULL,
  records integer NOT NULL, problem text, id text, took bigint, steps text, nr bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX runs_base ON runs (base, nr);
CREATE INDEX runs_id ON runs (id);
CREATE TABLE sends (
  id text PRIMARY KEY, base text NOT NULL REFERENCES bases ON DELETE CASCADE, workflow text NOT NULL,
  run text NOT NULL, step integer NOT NULL, request text NOT NULL, tries integer NOT NULL, next bigint NOT NULL,
  nr bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX sends_base ON sends (base, next);
CREATE INDEX sends_next ON sends (next);
CREATE INDEX sends_run ON sends (run);
CREATE TABLE schedules (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, workflow text NOT NULL, plan text NOT NULL, next bigint,
  PRIMARY KEY (base, workflow)
);
CREATE INDEX schedules_next ON schedules (next);
CREATE TABLE webhooks (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, workflow text NOT NULL, secret text NOT NULL,
  created text NOT NULL, PRIMARY KEY (base, workflow)
);
CREATE TABLE secret_headers (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, host text COLLATE "C" NOT NULL,
  name text COLLATE "C" NOT NULL, value text NOT NULL
);
-- One name, however it is written.
CREATE UNIQUE INDEX secret_headers_name ON secret_headers (base, host, lower(name));
CREATE TABLE connections (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, name text COLLATE "C" NOT NULL, app text NOT NULL,
  kept text NOT NULL, created text NOT NULL
);
CREATE UNIQUE INDEX connections_name ON connections (base, lower(name));
CREATE TABLE mail_days (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, day text NOT NULL, count integer NOT NULL,
  PRIMARY KEY (base, day)
);
CREATE TABLE script_runs (
  id text PRIMARY KEY, base text NOT NULL REFERENCES bases ON DELETE CASCADE, due text NOT NULL,
  started bigint NOT NULL, tries integer NOT NULL, nr bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX script_runs_base ON script_runs (base);
-- Who hears about changes, and what waits to be sent there.
CREATE TABLE change_hooks (
  id text PRIMARY KEY, base text NOT NULL REFERENCES bases ON DELETE CASCADE, address text NOT NULL,
  wanted text NOT NULL, secret text NOT NULL, person text NOT NULL, created text NOT NULL, stopped text,
  nr bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX change_hooks_base ON change_hooks (base);
CREATE TABLE reports (
  id text PRIMARY KEY, hook text NOT NULL REFERENCES change_hooks ON DELETE CASCADE, turn integer NOT NULL,
  body text NOT NULL, tries integer NOT NULL, next bigint NOT NULL, problem text, UNIQUE (hook, turn)
);
-- What people are told, what they want to be told, and the records they watch or have stopped watching.
CREATE TABLE notifications (
  id text PRIMARY KEY, person text NOT NULL, base text NOT NULL REFERENCES bases ON DELETE CASCADE,
  kind text NOT NULL, tbl text NOT NULL, record text NOT NULL, comment text, who text NOT NULL, fields text NOT NULL,
  more integer NOT NULL, since bigint NOT NULL, at bigint NOT NULL, read boolean NOT NULL, mail text NOT NULL,
  nr bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX notifications_person ON notifications (person, at);
CREATE INDEX notifications_mail ON notifications (person) WHERE mail = 'waits' AND NOT read;
CREATE TABLE notification_settings (person text PRIMARY KEY, off text NOT NULL, email boolean NOT NULL);
CREATE TABLE watches (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, tbl text NOT NULL, record text NOT NULL,
  person text NOT NULL, watching boolean NOT NULL, PRIMARY KEY (base, tbl, record, person)
);
-- Records that wait for AI, or where it failed if there is no next time, and how often each base asked it on a day.
CREATE TABLE ai_asks (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, table_id text NOT NULL, field text NOT NULL,
  record text NOT NULL, turn text NOT NULL, by text NOT NULL, name text NOT NULL, by_hand boolean NOT NULL,
  quiet boolean NOT NULL, tries integer NOT NULL, next bigint, problem text, nr bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY (base, table_id, field, record)
);
CREATE INDEX ai_asks_next ON ai_asks (next);
CREATE TABLE ai_days (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, day text NOT NULL, asked integer NOT NULL,
  PRIMARY KEY (base, day)
);
-- Links that show one view to anybody, and what fills tables from elsewhere.
CREATE TABLE view_links (
  id text COLLATE "C" PRIMARY KEY, base text NOT NULL REFERENCES bases ON DELETE CASCADE, in_table text NOT NULL,
  view text NOT NULL, print text NOT NULL UNIQUE, turn integer NOT NULL, person text NOT NULL,
  created text COLLATE "C" NOT NULL, ends bigint, password text, csv boolean NOT NULL
);
CREATE INDEX view_links_base ON view_links (base);
CREATE TABLE syncs (
  base text NOT NULL REFERENCES bases ON DELETE CASCADE, in_table text NOT NULL, person text NOT NULL,
  source text NOT NULL, source_base text, next bigint, updated text, problem text, PRIMARY KEY (base, in_table)
);
CREATE INDEX syncs_next ON syncs (next);
CREATE INDEX syncs_source ON syncs (source_base);`,
]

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

/** Everything in the file of an earlier version, each table after those it refers to. */
export const tables = [
  ...['files', 'bases', 'snapshots', 'shares', 'crowd', 'changes', 'edit_receipts', 'touches', 'gone', 'trails'],
  ...['base_files', 'form_files', 'form_passwords', 'runs', 'sends', 'schedules', 'webhooks', 'secret_headers'],
  ...['connections', 'mail_days', 'script_runs', 'change_hooks', 'reports', 'notifications'],
  ...['notification_settings', 'watches', 'ai_asks', 'ai_days', 'view_links', 'syncs'],
]

/** In bytes, how much of a snapshot is in one row. */
export const mostInPart = 1_000_000

/** Databases from before 0.9 had accounts of their own, and nobody in them is anybody here. */
const first = 12
/** What versions before 0.10 did to their SQLite file. These never change, and there are no new ones. */
export const oldSteps = [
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

/** Brings a copy of a file from before 0.10 to the last version that used SQLite, and its names to those of today. */
function upgrade(db: DatabaseSync): void {
  const at = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0)
  if (at > 0 && at < first)
    throw new Error('This database is from an earlier version, which had accounts of its own. Use a new file')
  const done = at === 0 ? 0 : at - first + 1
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
