# 0.11.0

Released on 1 January 2027. Agent Tables is written anew with Effect. The tools, the addresses, the pages and the
database are the same.

**To upgrade:** update Agent Access to 0.5.1 first, because it repairs a security fault, and then start this version with the
same database. This version brings the part of that repair that belongs in a product. Make a backup, as before every
upgrade. To go back, start 0.10.0 with the same database.

**What can break.** If you only run the app, only the last point is about you. The others are about programs of your own.

- `app` of `createTables` is no longer an app of Hono, and has no `get`, `use` or `route`. It has `fetch`, `request` and
  `routes`. Put your pages in an app of your own, and give it the rest:
  `mine.all('*', (c) => app.fetch(c.req.raw, c.env))`. `c.env` tells visitors apart.
- What the engine checks input with are schemas of Effect and no longer of Zod. If your program uses Effect too, take
  exactly `4.2.3`.
- What `LiveBase` or `MemoryBase` could not do fails with a `NotDone`. It is an `Error` with the same message, so
  `instanceof Error` and `error.message` work as before. Do not compare `error.name` with `'Error'`. `error.status` is new.
- `readChange` throws an `Error` that begins with "What is stored here is wrong", and no `ZodError`. Read `error.message`
  instead of `error.issues`.
- `kinds` of `@agent-tables/engine` and the lists in what the engine and `LiveBase` give have the type `readonly`. Copy
  one before you change it: `[...kinds].sort()`.
- `close()` takes 12 seconds at most when something hangs. A program that never calls it ends by itself once it has nothing
  left to do, now also with the built-in database.
- An address with broken codes, such as `%zz`, or with a fixed part in codes, such as `/%761/bases`, is not found. Names,
  IDs and secrets in codes work as before.

**What is better**

- **An edit is no longer lost on a bad connection.** The page took one that was saved, but whose answer broke off, for a
  refused one. Edits that waited were dropped when somebody left a base at that moment. Both are sent again now.
- What a change sets off is no longer lost if the server ends, or loses its database, right after the change was saved. It
  runs at the next start, or about two minutes after the database is back.
- An email that the mail server took while Agent Tables was stopping is not sent once more after the restart.
- An edit that was saved while an undo ran can be undone. After one lost request the page no longer goes on saying that it
  is not connected.
- A form that could not be sent says why.
- New for programs with Effect: `@agent-tables/server/effect`, and `excelIn`, `excelOf` and `excelOfBase` of
  `@agent-tables/engine`, which do what `readExcel`, `writeExcel` and `writeBaseExcel` do.

**Known limits**

- The server needs more of the processor than 0.10.0: about 18 ms in place of 8 to open a base of 5,000 records, and 1 ms
  in place of 0.3 for a small request. It starts about 0.3 seconds later and needs about 14 MB more memory.
- As in 0.10.0: if the connection to the database breaks while the run of a webhook is written, the sender can hear that it
  worked although the run failed. The list of runs says so.
- As in 0.10.0: if it breaks just when a change is saved, pages that are open can miss that change until they connect again.

# 0.10.0

**Back up the database before you upgrade.** 0.9 cannot open what 0.10 writes. To go back, start 0.9 with the old file.

- **The data is in Postgres now.** Usually you have nothing to do: the SQLite file of an earlier version moves by itself at
  the first start, into the folder `tables.db.postgres` beside it. The old file stays as it was. A large one takes a while.
- **It can use a Postgres server.** Set `DATABASE_URL`, and `SQLITE_FILE` once to take your data along. `DATABASE_POOL` says
  how many connections it opens. Run one copy of Agent Tables for each database, as before.
- **Files can go into a bucket** such as Cloudflare R2, with `S3_BUCKET` and the settings beside it. Without one they are
  in the database, and `MAX_FILE_MB` is then 200 at most. The built-in database needs much memory for large files.
- `LINK_SECRET` replaces the file with `.key` at its end, for servers without a disk.
- **In your own server**, `createTables` takes an opened database: `database: await openStore({ url })`. `url` is a
  server, a folder, `memory:` or the SQLite file from before. `bucket` is new, and `close` waits for what is going on.
- Only one program can open the built-in database at a time.

# 0.9.0

**Back up the database before you upgrade.** 0.8 cannot open it after 0.9 did. To go back, restore the backup.

- **What agents did is listed in Agent Access**: the tool, whether it worked and the ID of what it was about. Never
  the content. `KIT_OUTCOME_URL` and `KIT_OUTCOME_KEY` are gone, and Agent Kit no longer collects outcomes from here.
- **The panel that shows a base in a chat comes with Tables.** `read_base` names it, and any app that shows MCP Apps
  can open it. It lets people read and change only what they may.
- **Fixed: a file could not be imported** when a cell among numbers or dates held only a space. It is blank now.
- **Fixed: a change could be answered with an error although it was saved.** It happened when another base filled a
  table from this one and its last update was slow.
- **Fixed: writing at the same time as somebody else lost text.** An open cell of a grid wrote its old value over a new
  one, and the text in a record vanished when somebody else saved the same field. What you type stays now, and if both
  of you wrote, the page asks whose text to keep. Text in a cell also stays while you scroll, and Escape in a record
  saves it, as does going back in the browser.
- **An agent needs `publish` for whatever shows more to people without an account**, not only for a new link or an open
  form: a hidden column, another filter or another formula in a view with a link, more questions, options or time in an
  open form, and another password for a form or none. An agent without it is refused, and says so to its person.
- **Fixed: undo took away what others had written.** A new field that somebody has filled, a new option that somebody
  has chosen and a new kind of field with new values in it can no longer be undone.
- **Fixed: values changed on their way in.** In a CSV file, text that begins with a date stays text, and so do numbers of
  more than 15 digits. A decimal comma is read as one: 12,50 is 12.5 and 1.234,56 is 1234.56. A comma before three digits
  still stands between thousands, unless the column says otherwise. A time with an offset becomes that time in the time
  zone of the base, and 30 February is refused.
- **Fixed: a CSV file from here did not come back as it was.** `- milk` returned as `'- milk`.
- Fixed: filters on formulas, rollups and counters missed records when the number was written as text, as in `INV-0002`.
- The average, least and most of no numbers are nothing and no longer 0. `GET /v1/bases/:base/summary` says `null`.
- Fixed: `replace_text` sent again with its `changeId` was refused. It gives the first answer again.
- When something breaks inside the server, agents hear "Something went wrong here. Try again" and no internal text.
- An input that does not fit is refused as `Refused (invalid): …` on MCP, as it was over HTTP.
- It needs Node 26. The Docker image has it.
- Each release has `agent-tables-<version>.tgz`: unpack it, then `pnpm install --prod && pnpm start`.

What came before is in the [releases](https://github.com/levanify/agent-tables-sdk/releases).
