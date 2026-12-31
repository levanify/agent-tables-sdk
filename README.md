# Agent Tables

An Airtable-style app that people and AI agents work in together, on a server you own. Records, forms,
kanban views, dashboards and workflows.

Ask Claude to build a base for your clients and projects, with a pipeline and a request form. Change
whatever you like yourself while it works. Ask Codex tomorrow which projects are late. Everyone sees the
same records change as it happens, and the history says who did what.

![A kanban view of projects, with their companies, budgets and dates](docs/images/base.jpg)

- **Records.** 28 kinds of field, among them choices, dates, people, files, places, signatures, formulas,
  links between tables and rollups over those links.
- **Views.** Grid, kanban, calendar, timeline, gantt, gallery, list, chart and map, each with its own
  filters, sorting, groups, colors and hidden fields. Keep a view to yourself, or lock it.
- **Forms.** Share a link or show the form on another site, and every answer becomes a record. Questions,
  sections and pages can depend on earlier answers. Ask for files, or set a password.
- **Shared views.** A link shows one view to people without an account, with a password or a last day if you
  like, also inside your own site. They get what the view shows and nothing else of the base. A link
  works for as long as whoever made it sees all of the base.
- **Tables from elsewhere.** Fill a table from a view of another base, or from a CSV address. It follows
  its source, and your own fields beside it stay.
- **Pages.** Numbers, 15 kinds of chart, pivot tables and lists that follow the records. Press a bar to
  see what is in it. Go through records one by one and approve them, press buttons, fill in forms.
- **Apps.** The pages of a base on their own, at `/app/` and the ID of the base, without its tables. A page
  can say which role it is for. That keeps lists short and is no permission. What somebody may not see is
  said for its table, and then no page shows it either.
- **Workflows.** When a record changes, a form comes in, a schedule is due, another program calls or you
  press a button: find, change, add, delete and comment on records, send an email, post to Slack, Microsoft
  Teams, Discord or Google Chat, make an issue in Jira, GitHub or Linear or a page in Notion, or send
  records to any other system. Steps can branch, repeat and run a script. Try one on a record first, without
  saving or sending anything.
- **AI fields.** Let a language model sum up, sort, translate or pull a value out of other fields of a
  record, by hand or when they change. What you write over it stays. It needs a key for the Claude API.
- **Agents as colleagues.** An MCP server and a plain HTTP API do the same things. Agents use names, such
  as "Projects" and "Stage", and can only open what their person can.
- **Not everything for everyone.** An owner can say who sees a table, a field or only their own records,
  and who may change a field. The server never sends the rest, not to a page, a file or an agent.
- **You hear what concerns you.** Mentions, answers, records you are put in and changes of records you watch
  arrive behind a bell. Say for each kind whether you want it.
- **Nothing gets lost.** Every change is kept. Undo takes back your own change and leaves other
  people's alone. If two edits clash, the later one is told why instead of overwriting.
- **CSV and Excel in and out**, and a whole base as one JSON file.
- **In your language.** English, Español, Français, Deutsch, Português (Brasil), 日本語, 简体中文 and Tiếng Việt. AI made the
  translations and no native speaker has checked them yet, so corrections are welcome. Most messages that say why the
  server refused something, emails and the history are in English.

## Try it

You need Node 26 and pnpm: `npm install --global pnpm@10.11.1`.

```sh
pnpm install
pnpm dev
```

Open http://localhost:4500 and sign in with the key that the server prints when it starts. *Agents* has the
command to connect an agent. For Claude Code:

```sh
claude mcp add --transport http agent-tables http://localhost:4500/mcp --header "Authorization: Bearer me_..."
```

Then ask for something:

> Use Agent Tables to keep track of our job applicants: a table with their role and stage, a kanban by
> stage, and a form we can put on our site.

## Set up Agent Access

[Agent Access](https://github.com/levanify/agent-access-sdk) is a small server of its own. It keeps the accounts, groups and
invitations for every Agent Kit product, so people sign in once for all of them. You need it to share bases with other people. Alone, an owner key is enough.

**1. Start Agent Access**

```sh
git clone https://github.com/levanify/agent-access-sdk.git
cd agent-access-sdk
pnpm install
pnpm dev
```

It prints its address, http://localhost:8788, and an owner key. Sign in with the key, and give your name and
email address. You now run this server.

**2. Connect Agent Tables**

In Agent Access open **Projects**, and fill in **Connect a project**:

| Field | On your own computer | On a server |
| --- | --- | --- |
| Name | Agent Tables | Agent Tables |
| Address | `http://localhost:4500` | `https://tables.example.com` |
| Sign-in address | `http://localhost:4500/access/callback` | `https://tables.example.com/access/callback` |
| MCP address | `http://localhost:4500/mcp` | `https://tables.example.com/mcp` |
| Agents may be allowed to | `read`, `write` | the same |

Press **Connect**. It shows three settings, and the secret only this once.

**3. Give Agent Tables the three settings**

In the folder of Agent Tables, with the values you got:

```sh
export AGENT_ACCESS_URL=http://localhost:8788
export AGENT_ACCESS_ID=project_…
export AGENT_ACCESS_SECRET=secret_…
pnpm dev
```

Open http://localhost:4500 and sign in. You go to Agent Access, and come back signed in.

**4. Bring people in**

In Agent Access, make an organization and invite people to it by email address. Then open a base here, press **Share**, and choose a person, a group or everybody in the organization.

**5. Connect an agent**

Agents sign in by themselves. For Claude Code:

```sh
claude mcp add --transport http agent-tables http://localhost:4500/mcp
```

Start Claude Code, type `/mcp`, choose agent-tables and sign in. A page of Agent Access asks what the agent may do. Under
**Your agents** there, you can take that back, or make a key for a script that cannot open a browser.

**Good to know**

- Set only one of `AGENT_ACCESS_…`, `HOST_APP_…` and `OWNER_KEY`. With two of them the server does not start.
- Decide before you begin to work. With another one of the three, people get other IDs, and cannot open what they
  made before.
- Outside your own computer both servers need an `https://` address. Set `ORIGIN` to the one of the tables.
  [Run Agent Access](https://github.com/levanify/agent-access-sdk/blob/main/docs/self-hosting.md) has its settings, with sign-in by Google or a company account.
- With `docker compose`, put the three settings in `.env`. In Docker, `localhost` is the container itself, so give
  Agent Access an address that the container can reach too.
- Whoever is removed in Agent Access loses access here within about a minute.

## For programs

Everything the MCP tools do is also at `/v1`, with the same key:

```sh
curl http://localhost:4500/v1/bases -H "Authorization: Bearer me_..." -d '{"title": "Hiring"}'

curl http://localhost:4500/v1/bases/a_.../edits -H "Authorization: Bearer me_..." -d '{
  "revision": 0,
  "says": "Set up applicants",
  "edits": [
    {"edit": "addTable", "name": "Applicants", "fields": [
      {"name": "Name", "kind": "text"},
      {"name": "Stage", "kind": "choice", "options": ["New", "Interview", "Offer"]}
    ]},
    {"edit": "addView", "table": "Applicants", "name": "Pipeline", "kind": "kanban", "group": "Stage"},
    {"edit": "addRecords", "table": "Applicants", "records": [{"values": {"Name": "Ada", "Stage": "New"}}]}
  ]
}'
```

| | |
| --- | --- |
| `GET /v1/bases`, `POST /v1/bases` | List bases, make one |
| `GET /v1/bases/:base` | Its tables, fields, views, forms, dashboards and workflows |
| `POST /v1/bases/:base/rename`, `.../duplicate` | Rename a base, copy it |
| `GET /v1/bases/:base/records`, `.../records/:table/:record` | Records of a table or view, filtered, sorted and searched, or one by its IDs |
| `GET /v1/bases/:base/summary` | Counts, sums and averages, by group |
| `GET /v1/edits`, `GET /v1/functions` | Every edit and every formula function, with examples |
| `POST /v1/bases/:base/edits` | Make a batch of edits, all or none |
| `POST /v1/bases/:base/files`, `GET /v1/bases/:base/files/:file` | Add a file to a record, read a file |
| `POST /v1/bases/:base/undo`, `.../restore` | Take back one change, put the whole base back to a revision |
| `GET /v1/bases/:base/history`, `.../record-history` | Who changed what, in the base or in one record |
| `GET /v1/bases/:base/trash`, `POST /v1/bases/:base/trash` | Deleted records, bring them back |
| `GET /v1/bases/:base/comments`, `POST .../comments/files` | Comments on a record, add a file to one |
| `GET /v1/notifications`, `POST /v1/bases/:base/watch` | What your person was told, watch a record for them |
| `POST /v1/notifications/read`, `GET /v1/notifications/settings`, `POST` | Mark them as read, choose what your person is told |
| `GET /v1/bases/:base/duplicates` | Records that have the same values |
| `GET /v1/bases/:base/replace`, `POST /v1/bases/:base/replace` | See what a replacement would change, make it |
| `POST /v1/bases/:base/forms/password` | Set or take away the password of a form |
| `POST /v1/bases/:base/workflows/try`, `.../run`, `GET .../runs` | Try a workflow, run it, see what it did |
| `POST /v1/bases/:base/workflows/webhook`, `.../secrets` | The address that sets one off, keys for what it sends |
| `POST /v1/bases/:base/ai/run`, `.../ai/cancel`, `GET /v1/bases/:base/ai` | Have AI write a field, take that back, see what waits |
| `GET /v1/bases/:base/workflows/connections`, `POST`, `.../remove` | Connections to other services, such as Slack |
| `GET /v1/bases/:base/change-webhooks`, `POST`, `.../remove` | Have every change sent to your program |
| `POST /v1/bases/:base/import`, `GET /v1/bases/:base/csv` | CSV in and out |
| `POST /v1/bases/:base/import-excel`, `GET /v1/bases/:base/excel` | Excel in and out |
| `POST /v1/bases/:base/import-records` | Rows into a table that is there, with a preview |
| `GET /v1/bases/:base/links`, `POST /v1/bases/:base/links` | Public links to views |
| `GET /v1/bases/:base/syncs`, `POST /v1/bases/:base/syncs` | Tables that are filled from elsewhere |
| `POST /v1/bases/import`, `GET /v1/bases/:base/file` | A whole base as JSON |

`GET /v1/openapi.json` describes all of it for code generators.

If an answer to `POST /v1/bases/:base/edits` can get lost, send an `operationKey` of your own with it, a new one for each
edit you mean to make. The same request with the same key again changes nothing twice, and
`GET /v1/bases/:base/outcome?operationKey=...` says whether it was done. Only the same connection can ask.

Sharing a base, deleting it and connecting agents are only on the page, so that text an agent reads in a
base cannot talk it into them.

An agent needs `publish` from its person for whatever shows more to people without an account: a public link, an open
form, another column, question, option or record in one of these through a change of its settings, and another password
for a form or none. New records and values need only `write`, and a view with a link shows them if they pass its filter.

A change webhook sends a `POST` for each change: `{hook, base, change, revision, at, by, via, says, changes}`. Each of
`changes` has its `kind` (`added`, `changed`, `deleted` or `commented`), its `table` and `record`, and the `values` that
are new, by field name. After 500 records, `more` counts the rest. They come in order, and one that fails is tried
again for about a day before the webhook stops. The headers `webhook-id`, `webhook-timestamp` and `webhook-signature`
follow [Standard Webhooks](https://www.standardwebhooks.com), so its libraries can check them with the secret you got.
The same `webhook-id` can arrive twice.

## In your own app

`@agent-tables/react` has the editor as a component. `MemoryBase` needs no server; `LiveBase` connects
to one.

```tsx
import { BaseEditor, MemoryBase } from '@agent-tables/react'
import '@agent-tables/react/editor.css'

const base = new MemoryBase()

export const Tables = () => <BaseEditor host={base} />
```

The editor speaks English until you choose another language, once and before the first render:

```tsx
import { languageFor, speakIn } from '@agent-tables/react'

await speakIn(languageFor(navigator.languages), navigator.languages)
```

Each language is loaded only when it is chosen. For one that is not there, `speak('it', words)` takes words of
your own, in the shape of `packages/react/src/words/en.json`. What is missing shows in English.

Panels, views, widgets and buttons of your own go in with `extensions`: see [docs/extensions.md](docs/extensions.md).

The packages are not on npm yet. Use them from a checkout of this repository.

## Run it for real

```sh
echo "OWNER_KEY=$(openssl rand -base64 18)" >> .env
docker compose up --detach
```

Everything is in a Postgres database that is built into the server, in the `data` volume. The file with `.key` at its end
beside it is what addresses of shared views are made with. Without it links go on working, but cannot be copied again.

### On a Postgres server

Set `DATABASE_URL` to an empty database of its own, such as `postgres://tables:password@db.example.com/tables`. The login
has to own that database and needs no other rights. Set `LINK_SECRET` too, and nothing has to stay on the disk.

Run one copy of Agent Tables for each database, also there. Open bases, live pages and limits on tries are in its memory,
and each copy would run the workflows by itself. For an update, stop the old copy before you start the new one.

Large files belong in a bucket. The built-in database takes about 1 GB of memory for a moment to store a file of 16 MB, and
more for larger ones. With `S3_BUCKET`, files go there instead, and the database keeps the rest.

### From a version before 0.10

Before 0.10 there was one SQLite file. It moves by itself when the server starts for the first time: what is in
`tables.db` goes to the folder `tables.db.postgres` beside it. The old file stays as it was, and nothing reads it any more.

To move it to a server instead, set `DATABASE_URL` to an empty database and `SQLITE_FILE` to the old file for the first
start. Databases from before 0.4 had accounts of their own, and do not open any more.

### Backups

Stop the server and copy the whole `data` volume, or use `pg_dump` where `DATABASE_URL` is set. Keep the `.key` file or
`LINK_SECRET` with it, and the bucket if there is one. An older server does not open the data of a newer one, so make a
copy before an upgrade. Only one program can open the built-in database at a time.

### Who your people are

Agent Tables has no accounts of its own. One of these settings says who comes in. Set exactly one:

| Setting | For |
| --- | --- |
| `AGENT_ACCESS_URL`, `AGENT_ACCESS_ID`, `AGENT_ACCESS_SECRET` | **A team.** [Agent Access](https://github.com/levanify/agent-access-sdk) has the accounts, organizations, groups, invitations and agents. [Set it up](#set-up-agent-access) step by step |
| `HOST_APP_URL`, `HOST_APP_SECRET` | **Your own app**, whose people are signed in already. It signs a short token for each of them |
| `OWNER_KEY` | **Just you.** A key of at least 16 characters that you make up. You sign in with it, and there is nobody to share with |

On your own computer you need none of them. The server then makes an owner key, keeps it in `owner-key` beside the
database and prints it at every start.

A new base belongs to an organization, and only the person who made it can open it. They share it with colleagues,
groups, everybody in the organization, or somebody outside by their email address. Whoever is taken off a base loses it
at once. Whoever leaves the organization loses it within about a minute, also while they have it open. An organization
that does not allow opening things to the internet has no open forms and no public links.

### Settings

| Setting | |
| --- | --- |
| `ORIGIN` | The address people open, such as `https://tables.example.com`. Put a proxy that ends TLS in front |
| `PORT`, `HOST` | Where it listens. 4500 and 127.0.0.1, or 0.0.0.0 in Docker |
| `DATABASE` | Where the built-in database is, `/data/tables.db` in Docker. A SQLite file from before 0.10 moves by itself |
| `DATABASE_URL` | A Postgres server to use instead, such as `postgres://tables:password@db.example.com/tables` |
| `DATABASE_POOL` | Most connections to that server at once. 5 by default |
| `SQLITE_FILE` | Fills a new, empty database on that server from the SQLite file of an earlier version |
| `LINK_SECRET` | At least 32 letters that addresses of shared views are made with. Without it, they are in a file beside `DATABASE`. To keep the addresses you have, take what is in that file |
| `S3_BUCKET`, `S3_ENDPOINT`, `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | A bucket for the contents of files, at Cloudflare R2, Amazon S3 or another service that works the same way. Without it, they are in the database. Files from before stay in the database |
| `PROXIES` | How many proxies stand in front, such as `1`. Without it, everybody behind a proxy shares one limit on tries and uploads of forms and shared views. Set too high, visitors can get round the limits |
| `SEND_TO` | Hosts that workflows and change webhooks may send to and tables may be filled from, such as `hooks.slack.com,api.github.com`. None by default |
| `SMTP_URL`, `MAIL_FROM` | The mail server for emails of workflows and notifications, such as `smtps://user:password@smtp.example.com`, and the address they come from. Without them, there is no email |
| `MAX_FILE_MB` | How large one file may be. 25 by default, 200 at most, or 500 with a bucket. The proxy in front has to let it through too |
| `MAX_BASE_FILES_MB` | How much the files of one base may take, with those its history keeps. 1000 by default |
| `AI_KEY` | A key for the Claude API, for AI fields. Without it everything else works |
| `AI_MODEL` | The model that writes them. `claude-haiku-5-5` by default |
| `AI_URL` | Another address that takes the same requests, such as a gateway |
| `AI_CREDITS` | Credits that one answer of AI takes from the organization of the base, where Agent Access counts them. None by default |
| `AI_PER_DAY` | How often one base may ask AI on one day. 1000 by default. What is over waits for the next day |
| `MAP_TILES` | Pictures for maps, such as `https://tile.example.com/{z}/{x}/{y}.png`. Browsers then ask that host for them, so it sees which places people look at. Without it, maps show land and borders that come with the app |
| `MAP_CREDIT` | Who made those pictures. Shown in a corner of each map, as most of their makers ask |

A base is held in memory while it is open. With 40,000 records in one, an edit takes about 15 ms and a search with sorting
about 45 ms on a laptop. Each fiftieth edit takes about 200 ms, because the whole base is saved with it.

Pages may use the camera, to scan barcodes, and the position of the device, to fill in a place, only over
HTTPS or on localhost. Scanning also needs a browser that can read barcodes, such as Chrome on Android.

## Status

Agent Tables is young, and has not had long use in production. [The changelog](CHANGELOG.md) says what changed.

Not there yet: more than one server for the same bases. [The parity map](docs/parity.md) compares it with Airtable, Univer and others.

## How it is built

| | |
| --- | --- |
| [`packages/engine`](packages/engine) | What a base is, and every edit it takes. Runs in browsers and on servers |
| [`packages/react`](packages/react) | The editor, and the live connection to a server |
| [`packages/server`](packages/server) | Sharing, live changes, forms, workflows, MCP and HTTP, on Postgres |
| [`app`](app) | The app that puts them together |

[Agent Whiteboard](https://github.com/levanify/agent-whiteboard-sdk) and
[Agent Office](https://github.com/levanify/agent-office-sdk) do the same for boards and for documents,
spreadsheets and slides.
