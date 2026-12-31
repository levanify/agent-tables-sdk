# Feature parity map

How Agent Tables compares with Airtable, Univer Bases (docs v1.7.0) and six others: NocoDB, Baserow, Teable,
Lark Base, Notion and SmartSuite. Vendor columns come from the vendors' documentation, read on 24 December
2026. No product was tested.

- **Vendors**: yes, paid (on a paid plan), partial, no, or ? (the documents we read do not say).
- **Others**: how many of the six document it, free or paid.
- **Today**: what our code does, on 24 December 2026.
- **Plan**: *decide* needs a product decision. *Later* is a real gap we have not planned.

## Still missing

Nothing that both Airtable and Univer have is missing. One gap is left: a ready-made connection to Google Sheets in
workflows, which needs OAuth.

## What was tried, and what was not

Every screen was used in Chrome, on a large and a small window. Slack and the other services of workflows, email and AI
were only tried against stand-ins on the same computer, never against the real ones. The request to Jira is the least
certain. Reading a code with a real camera was not tried either.

Things to know:

- Behind a proxy, set `PROXIES`, or all visitors share one limit on tries. These limits start again with the server.
- Keep the file `<database>.key`, or `LINK_SECRET`, together with the database. Without it, addresses of shared views cannot be copied again.
- A shared chart sends the values it is drawn from, not only its totals.
- A field without equal values, or the number of a record, can show somebody that a record they cannot see is there.

## Fields

| Feature | Airtable | Univer | Others | Today | Plan |
| --- | --- | --- | --- | --- | --- |
| Text, long text, number, date, checkbox, choice, email, URL, phone | yes | yes | 6 | yes | |
| Percent and money | yes | yes | ? | yes, as number formats | |
| Rating | yes, up to 10 | yes | 5 | yes, up to 10, with 4 signs | |
| Person | yes | yes | 6 | yes, one or many | |
| Attachment | yes | yes | 6 | yes, with pictures and previews | |
| Made at, made by | yes | yes | 6 | yes | |
| Changed at, changed by | yes | yes | 6 | yes, of the record or of chosen fields | |
| Auto-number | yes | yes, with patterns | 6 | yes, with a prefix and digits | |
| Duration | yes | no | ? | yes | |
| Button | yes | no | 6 | yes, opens an address | |
| Barcode | yes | no | 2 | yes, 6 kinds, scanned with the camera where the browser can | |
| Rich text | yes | ? | ? | yes | |
| Progress bar | ? | yes | ? | yes | |
| Description, default value | yes | yes | ? | yes | |
| Unique values | not found | ? | ? | yes | |
| Location | no | no | 4 | yes, an address and a point, no search for addresses | |
| Signature | no | no | 2 | yes, drawn or typed | |
| AI field | paid | not found | 5 | yes | |

## Links and formulas

| Feature | Airtable | Univer | Others | Today | Plan |
| --- | --- | --- | --- | --- | --- |
| Two-way links | yes | ? | 6 | yes | |
| Rollup | yes | partial, by formula | 6 | 13 ways | |
| Lookup that keeps its look | yes | partial, by formula | 6 | yes | |
| Condition on a lookup or rollup | yes | ? | 4 | yes | |
| Only one linked record, filtered picker | yes, partly paid | single or many | ? | yes | |
| Formulas | about 75 functions | engine names 526, usable set unknown | 6 | 88 functions | |
| Lookup without a link field | not checked | by formula | 2 | yes, by up to 3 pairs of equal fields | |

## Views

| Feature | Airtable | Univer | Others | Today | Plan |
| --- | --- | --- | --- | --- | --- |
| Grid, kanban, calendar, gallery | yes | yes | 6 | yes | |
| Timeline | paid | no | 4 | yes | |
| Gantt with dependencies | paid | yes | 3 | yes, moves what follows if wanted, with saved plans | |
| List with sub-records | yes | hierarchy in the grid | 2 have a list | yes, 5 levels | |
| Row height, frozen columns, order per view | yes | yes | ? | yes | |
| Record colours | paid | yes | 5 | yes | |
| Column summaries | yes | yes | 5 | 18 kinds | |
| Grouping | 3 levels | many | 6 | 3 levels | |
| Nested filter groups | 2 levels | no | 5 | 3 levels | |
| Relative dates | yes | in colours only | ? | yes, in the time zone of the base | |
| Locked views | paid | view switch | 4 | yes | |
| Personal views | paid | ? | 6 | yes, others never get them | |
| Map | no | no | 3 | yes, land and borders, or tiles of a server you choose | |
| Chart as a view | no | pivot | 2 | yes, every chart kind | |
| Public link to a view | yes | no | 5 | yes | |

## Records

| Feature | Airtable | Univer | Others | Today | Plan |
| --- | --- | --- | --- | --- | --- |
| Range select, copy, paste, undo | yes | yes | ? | yes | |
| Fill handle | yes | ? | ? | yes | |
| Find next and previous | yes | yes | ? | yes | |
| Find and replace | ? | ? | ? | yes | |
| Comments | yes | yes | 6 | yes | |
| Mentions | yes | ? | ? | yes | |
| Replies and reactions | not confirmed | yes | ? | yes | |
| Attachments in comments | yes | yes | ? | yes | |
| History of a base, with restore | snapshots | yes, needs a server | 5 | yes | |
| History of one record | yes | yes | 5 | yes | |
| Trash | 7 to 30 days | ? | 5 | yes, bases and records | |
| Record templates | paid | no mention | 2 | yes | |
| Find and merge duplicates | paid | ? | 2 | yes | |
| Notifications, watching a record | yes | ? | ? | yes | |
| Print, save as PDF | yes | no | ? | yes, views, records and pages | |

## Forms

| Feature | Airtable | Univer | Others | Today | Plan |
| --- | --- | --- | --- | --- | --- |
| Public form | yes | no form view | 6 | yes | |
| Conditional questions | yes | in separate web apps | 5 | yes, several rules | |
| Sections and pages | yes | ? | ? | yes, with conditions | |
| Filled in from the address | yes | ? | 5 | yes | |
| Go to an address afterwards | yes | ? | ? | yes | |
| Closing date, limit on answers | ? | ? | ? | yes | |
| File questions | yes | ? | ? | yes | |
| Password, embedding | yes | ? | ? | yes | |

## Dashboards and apps

| Feature | Airtable | Univer | Others | Today | Plan |
| --- | --- | --- | --- | --- | --- |
| Number, bars, line, pie | yes | yes | 5 have dashboards | yes | |
| Stacked, area, donut, scatter | mostly | yes | varies | yes | |
| Pivot table | paid | yes | 2 | yes | |
| Dashboard filters, click through to records | yes | table filter | ? | yes | |
| Free layout | yes | yes | ? | yes | |
| Radar, funnel, treemap, sankey and similar | no | yes | 2 have some | yes, also gauge, heatmap, waterfall and columns with a line | |
| Custom app pages with buttons and record review | yes | no | ? | yes, also as an app at its own address. No pictures on pages | |

## Workflows

| Feature | Airtable | Univer | Others | Today | Plan |
| --- | --- | --- | --- | --- | --- |
| Record added, matches, form sent | yes | no | 6 | yes | |
| Record changed, by hand | yes | no | 6 | yes | |
| Schedule | yes | no | 6 | yes | |
| Incoming webhook | yes | no | 5 | yes | |
| Set values, add a record, send a request | yes, requests by script | no | 6 | yes | |
| Find, change, delete, comment | yes | no | ? | yes | |
| Branches and loops | yes | no | 5 | yes, inside each other up to 3 deep | |
| Try it, retries, run details | yes | no | ? | yes | |
| Email, Slack, Google, Microsoft, Jira and others | yes, some paid | no | ? | email, Slack, Teams, Discord, Google Chat, Jira, GitHub, Linear and Notion; no Google Sheets, which needs OAuth | |
| Scripts | yes, free plan unclear | no | 5 | yes, JavaScript for a second without network | |

## Access

| Feature | Airtable | Univer | Others | Today | Plan |
| --- | --- | --- | --- | --- | --- |
| Roles for a base | 5 roles | host app decides | ? | 4 roles | |
| Permission for a table | ? | ? | ? | who sees it, by role | |
| Permission for a field | paid | switches, host enforces | 5 | who sees and who changes it, by role | |
| Permission for single records | not confirmed; filters in interfaces | no | **6** | own records only, by maker or person field | |

The server works out what each person sees and sends only that, also in live changes, histories, files and answers to
agents. Who does not see or change everything changes records, comments and their own views, and has no history or trash
of the whole base. Rules are for roles, not for single people or groups.

## Import, export and developers

| Feature | Airtable | Univer | Others | Today | Plan |
| --- | --- | --- | --- | --- | --- |
| CSV in and out | yes | yes | 6 | yes, also into an existing table | |
| Excel in | yes | yes | 5 | yes | |
| Excel out | no | yes | 4 | yes | |
| Whole base as a file | no | ? | 1 | yes, JSON without people, files and comments | |
| REST API | yes | no | 6 | yes, with OpenAPI | |
| Update or add by matching fields | yes | ? | ? | yes | |
| Webhooks that report changes | yes | no, in-page events | 3 | yes, signed and in order | |
| MCP that reads and edits bases | yes | no, documentation only | 6 | yes | |
| Synced tables | paid | no, needs an own agent | 4 | yes | |
| Extensions | paid, about 35 | plugins in code | ? | in code, 2 come with the app | |
| Languages of the interface | ? | 19 | ? | 8, translated by AI and not checked by native speakers | |
| Records in one base | 1,000 free, 50,000 Team, 125,000 Business | ? | ? | 100,000 | |

## Where the vendors' documents are weak

- Airtable's pages disagree on scripts in the free plan and on how long Business history is kept.
- Univer's option names, chart kinds and footer calculations were seen in its published packages, not in its guides.
- Many SmartSuite and some Lark Base answers rest on index pages or search summaries. Check them before quoting.
- Features that Univer says an app or an agent can build itself are not counted as built in.

## Sources

- Univer: <https://docs.univer.ai/overview/features/relational-table>, <https://docs.univer.ai/guides/bases/features/core/fields>,
  <https://docs.univer.ai/guides/bases/features/core/views>, <https://docs.univer.ai/guides/bases/features/dashboard>,
  <https://docs.univer.ai/guides/bases/features/core/permissions>, <https://docs.univer.ai/guides/bases/features/import-export>
- Airtable: <https://airtable.com/developers/web/api/field-model>, <https://support.airtable.com/docs/formula-field-reference>,
  <https://support.airtable.com/docs/airtable-plans>, <https://support.airtable.com/articles/5189551686> (views),
  <https://support.airtable.com/articles/9431794285> (forms), <https://support.airtable.com/articles/8078126534> (interfaces),
  <https://support.airtable.com/articles/3669392397> (automations), <https://support.airtable.com/articles/2849803278> (sync)
- NocoDB: <https://nocodb.com/docs/product>. Baserow: <https://baserow.io/user-docs>. Teable: <https://help.teable.ai/llms.txt>
- Lark Base: <https://www.larksuite.com/hc/en-US/articles/360048488184-use-views-in-base>.
  Notion: <https://www.notion.com/help/category/databases>.
  SmartSuite: <https://help.smartsuite.com/en/articles/4765984-smartsuite-view-types>
