/** The tables of the database, and how they came to be. */
import { FILES_STEP } from '@agent-kit/database'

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

/** Everything in the file of an earlier version, each table after those it refers to. */
export const tables = [
  ...['files', 'bases', 'snapshots', 'shares', 'crowd', 'changes', 'edit_receipts', 'touches', 'gone', 'trails'],
  ...['base_files', 'form_files', 'form_passwords', 'runs', 'sends', 'schedules', 'webhooks', 'secret_headers'],
  ...['connections', 'mail_days', 'script_runs', 'change_hooks', 'reports', 'notifications'],
  ...['notification_settings', 'watches', 'ai_asks', 'ai_days', 'view_links', 'syncs'],
]

/** In bytes, how much of a snapshot is in one row. */
export const mostInPart = 1_000_000
