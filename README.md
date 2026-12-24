# Agent Tables

An Airtable-style app that people and AI agents work in together, on a server you own. Records, forms,
kanban views, dashboards and workflows.

Ask Claude to build a base for your clients and projects, with a pipeline and a request form. Change
whatever you like yourself while it works. Ask Codex tomorrow which projects are late. Everyone sees the
same records change as it happens, and the history says who did what.

![A kanban view of projects, with their companies, budgets and dates](docs/images/base.jpg)

- **Records.** 17 kinds of field, among them choices, dates, ratings, formulas, links between tables
  and rollups over those links.
- **Views.** Grid, kanban, calendar, timeline and gallery, each with its own filters, sorting, groups
  and hidden fields.
- **Forms.** Share a link and every answer becomes a record. Questions can depend on earlier answers.
- **Dashboards.** Numbers, bars, lines and pies that follow the records.
- **Workflows.** When a record is made, changed or sent through a form: change it, add another, or send
  it to another system.
- **Agents as colleagues.** An MCP server and a plain HTTP API do the same things. Agents use names, such
  as "Projects" and "Stage", and can only open what their person can.
- **Nothing gets lost.** Every change is kept. Undo takes back your own change and leaves other
  people's alone. If two edits clash, the later one is told why instead of overwriting.
- **CSV in and out.**

## Try it

You need Node 22.19 or later and [pnpm](https://pnpm.io).

```sh
pnpm install
pnpm dev
```

Open http://localhost:4500 and make the first account. Then make a key on the Agents page and connect
an agent. For Claude Code:

```sh
claude mcp add --transport http agent-tables http://localhost:4500/mcp --header "Authorization: Bearer atb_..."
```

Then ask for something:

> Use Agent Tables to keep track of our job applicants: a table with their role and stage, a kanban by
> stage, and a form we can put on our site.

## For programs

Everything the MCP tools do is also at `/v1`, with the same key:

```sh
curl http://localhost:4500/v1/bases -H "Authorization: Bearer atb_..." -d '{"title": "Hiring"}'

curl http://localhost:4500/v1/bases/a_.../edits -H "Authorization: Bearer atb_..." -d '{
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
| `GET /v1/bases/:base/records` | Records of a table or view, filtered, sorted and searched |
| `GET /v1/bases/:base/summary` | Counts, sums and averages, by group |
| `GET /v1/edits` | Every edit there is, with an example of each |
| `POST /v1/bases/:base/edits` | Make a batch of edits, all or none |
| `POST /v1/bases/:base/undo` | Take back one change |
| `GET /v1/bases/:base/history` | Who changed what |
| `POST /v1/bases/:base/import`, `GET /v1/bases/:base/csv` | CSV in and out |

`GET /v1/openapi.json` describes all of it for code generators.

## In your own app

`@agent-tables/react` has the editor as a component. `MemoryBase` needs no server; `LiveBase` connects
to one.

```tsx
import { BaseEditor, MemoryBase } from '@agent-tables/react'
import '@agent-tables/react/editor.css'

const base = new MemoryBase()

export const Tables = () => <BaseEditor host={base} />
```

The packages are not on npm yet. Use them from a checkout of this repository.

## Run it for real

```sh
docker compose up --detach
```

Everything is in one SQLite file, in the `data` volume. Make the first account before you let anyone
else reach the server: the first one needs no invitation, and all later ones do.

| Setting | |
| --- | --- |
| `ORIGIN` | The address people open, such as `https://tables.example.com`. Put a proxy that ends TLS in front |
| `PORT`, `HOST` | Where it listens. 4500 and 127.0.0.1, or 0.0.0.0 in Docker |
| `DATABASE` | The SQLite file |
| `SEND_TO` | Hosts that workflows may send records to, such as `hooks.example.com,localhost:9000`. None by default |

A base is held in memory while it is open. With 40,000 records in one, an edit takes about 7 ms and a
search with sorting about 45 ms on a laptop.

## Status

This is version 0.1 and has not had production use.

Not there yet: attachments, fields for people, workflows on a schedule, filters inside filters, signing
in with Google or Entra ID, OAuth for agents, and more than one server for the same bases.

## How it is built

| | |
| --- | --- |
| [`packages/engine`](packages/engine) | What a base is, and every edit it takes. Runs in browsers and on servers |
| [`packages/react`](packages/react) | The editor, and the live connection to a server |
| [`packages/server`](packages/server) | Accounts, sharing, live changes, forms, workflows, MCP and HTTP, on SQLite |
| [`app`](app) | The app that puts them together |

[Agent Whiteboard](https://github.com/levanify/agent-whiteboard-sdk) and
[Agent Office](https://github.com/levanify/agent-office-sdk) do the same for boards and for documents,
spreadsheets and slides.
