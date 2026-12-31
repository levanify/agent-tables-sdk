# Working on Agent Tables

```sh
pnpm install
pnpm dev             # http://localhost:4500
pnpm check           # standard, lint, types and tests: run this before you finish. CI runs the same
TEST_DATABASE_URL=postgres://postgres:test@localhost:5432/postgres pnpm test  # on a server and not the built-in database
pnpm test:browser    # the built page and the panel, in the Chrome of this computer or the browser in CHROMIUM
pnpm vitest run packages/engine/src/forms.test.ts                            # one file
FAST_CHECK_RUNS=5000 pnpm vitest run packages/engine/src/properties.test.ts  # more random work, as at night
```

You need the Node version in `.node-version`. Three packages build on each other: `engine` is pure and runs everywhere,
`react` is the editor, `server` keeps bases, people and agents in Postgres. `app` puts them together. All of it is built
with Effect 4: how, is in `docs/effect.md` and `standard/effect.md` of agent-kit, and `pnpm standard` names what does not fit.

## Where things go

<!-- map: made from standard.json by `node scripts/standard.mjs --write` -->

| Path | Kind | Holds |
| --- | --- | --- |
| `packages/engine/src/refusal.ts` | data | why something was not done, and who may do what |
| `packages/engine/src/index.ts` | index | what others use of the engine |
| `packages/engine/src/` | rules | what a base is, and all that is worked out from one: edits, formulas, filters, undo, who sees what |
| `packages/server/src/data/` | data | the tables of the database, and why something is refused |
| `packages/server/src/rules/` | rules | who asks, what a file is, what may be in a change |
| `packages/server/src/services/` | services | bases with their changes, people and files, and the work that goes on beside them |
| `packages/server/src/actions/` | actions | what people and agents can do |
| `packages/server/src/index.ts` | index | what others use of the server, with promises |
| `packages/server/src/effect.ts` | index | the same for programs with Effect |
| `packages/server/src/server.ts` | runtime | the whole server: its services in one runtime |
| `packages/server/src/store.ts` | start | opens the database |
| `packages/server/src/crash/` | tests | what survives a stop in the middle |
| `packages/server/src/stock.ts` | tests | what the tests share |
| `packages/server/src/crew.ts` | tests | what the tests share |
| `packages/server/src/test-server.ts` | tests | what the tests share |
| `packages/server/src/action-examples.ts` | tests | what the tests share |
| `packages/server/src/edge/` | edge | the actions over HTTP and MCP, the live connection and the pages for people without an account |
| `packages/server/panel/` | pages | the small page inside a chat |
| `packages/react/src/index.ts` | index | what others use of the editor |
| `packages/react/src/` | pages | the editor of a base, and its live connection |
| `packages/react/scripts/` | script | words in other languages, and the map of the world |
| `app/src/running.ts` | tests | the app as a program of its own, for tests |
| `app/src/settings.ts` | settings | all settings, from the environment |
| `app/src/main.ts` | start | the server of its own |
| `app/src/kept.ts` | start | the keys that it makes for itself once |
| `app/src/last-answers.ts` | start | what becomes of requests when it stops |
| `app/src/page-files.ts` | start | the page as it was built |
| `app/src/page/` | pages | the page of the app |
| `app/src/extensions/` | pages | what an extension brings |
| `app/vite.config.ts` | script | how the page is built |
| `evals/` | script | how long typical jobs take |
| `scripts/` | script | checks and the release |

| Kind | What it is | May import |
| --- | --- | --- |
| data | schemas, IDs and errors | data |
| index | what a package shows to others: only export lines | what it shows |
| rules | product logic and calculations, as plain functions | rules, data |
| services | rights, transactions, jobs and calls to other systems | services, rules, data, settings |
| actions | one definition for each thing that an agent or a program can do | actions, services, rules, data |
| runtime | the one bridge between promises and Effect, and the public functions with promises | everything |
| start | starts the program and puts all services together | everything |
| tests | tests, and what only they use | everything |
| edge | MCP, HTTP and commands: takes a call and gives it to an action | edge, actions, data, settings, views, client |
| pages | what runs in a browser | pages, client, rules, data |
| script | tools for the people and agents who work here | everything |
| settings | what the program is told from outside, read once with Config | settings, data |

<!-- /map -->

| To add or change | Start in |
| --- | --- |
| A kind of field | `packages/engine/src/model.ts` and `values.ts`, then `packages/react/src/cells` |
| An edit | `packages/engine/src/edits`, listed in `packages/engine/src/edits/all.ts` |
| A function for formulas | `packages/engine/src/functions` |
| Something an agent or a program can do | `packages/server/src/actions/`, by what it is about. MCP, HTTP and OpenAPI are made from that list |
| Something only a person can do in the browser | `packages/server/src/edge/page-routes.ts`, and `open-routes.ts` for forms and links without an account |
| Who may do what | `services/bases.ts` with `rules/people.ts` in the server. What of a base they see: `sight.ts` and `access.ts` in the engine |
| Whether somebody may share or sync from a base | `packages/server/src/services/passing-on.ts` |
| Something people are told about | `packages/engine/src/inbox.ts` and `packages/server/src/rules/news.ts` |
| What is stored | a new step at the end of `steps` in `packages/server/src/data/tables.ts` |
| Work beside the requests, such as sends, schedules and syncs | `packages/server/src/services`, listed in `all.ts` in the order in which they start |
| Why something is refused | `packages/server/src/data/refusals.ts`: each reason with its status |
| The panel beside a chat | `packages/server/src/edge/panel.ts` |
| A view | `packages/react/src/editor/views` |
| A page | `app/src/page` |
| A language | `packages/react/src/words`, with its name in `languages.ts`. The texts to translate are in `en.json` there |
| An extension that comes with the app | `app/src/extensions`, with only what [docs/extensions.md](docs/extensions.md) names |
| A setting | `app/src/settings.ts`, `compose.yaml` and the README |

## Rules

Tests named without a folder are in `packages/server/src`.

| Rule | Enforced by |
| --- | --- |
| The engine imports no page, no server and nothing of Node. A page knows the server only by its addresses | lint |
| No `useEffect`. Load data through `app/src/page/resource.ts`, and act in the event that asks for it | lint |
| Only `store.ts` opens the database, and each table is written in one file | lint, `store.test.ts` |
| Everything stored belongs to a base, and a base to its organization. Strangers see and change nothing | `store.test.ts`, `actions.test.ts`, `endpoints.test.ts` |
| A released step of `data/tables.ts` never changes, those of `data/old-tables.ts` for SQLite included, and a file of 0.8 keeps everything. Add the hash of a new step | `store.test.ts` |
| Every edit has an example that fits its input. The same edit gives the same base everywhere, IDs included, and undo gives back the base from before | `engine.test.ts` and `properties.test.ts` in the engine |
| Every action has an example. It runs over MCP and HTTP, for each role, for strangers and twice | types, `actions.test.ts` |
| Every other address has an example that runs for each role, for strangers and without signing in | `endpoints.test.ts` |
| Agent Access hears once of each action, also when it was refused or failed, and never what was in it | `actions.test.ts`, `perform.test.ts` |
| A tool that Agent Kit offers has a contract, and a released one stays as it is or raises its `actionVersion` | `kit.test.ts` |
| Nothing that is hidden from somebody reaches them by any action, page, file, message or link | `access.test.ts`, `view-links.test.ts` |
| Everything that others use is in `catalogue.json` with a test that fails when it breaks | `app/src/catalogue.test.ts`, `scripts/standard.mjs` |
| Every text that people read goes through `say` or `sayCount`, as one whole sentence with `{places}`. Run `pnpm words` after a change | `words.test.ts` in `packages/react/src/words` |
| All packages have the version that `CHANGELOG.md` begins with | `app/src/catalogue.test.ts` |
| No lost promises, import cycles, `any` or `!`, and at most 500 lines in a file, or the number in `standard.json` | lint, `scripts/standard.mjs` |

These need judgment:

- A base is one tree that is never changed in place, and it changes only through edits. A change is a list of places with
  their new values. That makes undo, history and clashes work for every edit without code of its own.
- A refusal has a reason that a person can act on. In the engine it is a value (`Refusal`), because the page needs it at
  once. In the server it is an error of `data/refusals.ts`, and `orRefuse` makes one of the other. Whatever is a mistake of
  ours is a defect, and nobody outside sees its text.
- **A failure takes back the whole transaction.** What has to stay although the request is refused, such as a counted try,
  the note of a run that failed or that this person was here, is written after it (`services/turn-for.ts`), or the refusal
  stays a value until the transaction is over (`data/as-values.ts`).
- What is written because of what was read, such as a limit, a revision or the last owner, is one turn of its base:
  `changes.alone`, or `turns.save` below it. Every query inside is part of it by itself. Do not wait there for AI, a person
  or another server. What a turn sets off runs after it, and `Going` waits for that when the server stops.
- Only one server works on a database. Open bases, live pages, limits on tries and what is on its way are in its memory.
- `bases.open` gives a base as its person sees it. Read the whole base only for work that nobody gets to see.
- Who somebody is comes from `People` of `@agent-access/client`, and nothing here has accounts. `services/crowd.ts` keeps what was
  last heard of everybody else, for what runs when nobody asks. Hiding a button is not a check.
- Shared state of the editor is a model with a pure `update` in `packages/react/src`, run by `program.ts`. Edits that the server
  does not have yet are in `live-state.ts`, and `live-base.ts` sends them. Read their tests before you change either.
- The engine reads the clock in one place, `packages/engine/src/clock.ts`, because NOW() and "today" are needed deep inside what
  about 300 places call. That is not work left over. New code gets the time as a value where it can. `excel.ts` and `zip.ts`
  are effects among plain functions, because browsers unpack only in streams.
- What a person can do on the page, an agent can do too. Only giving people access, deleting a base, signing in and
  connecting agents stay on the page. An agent acts as its person, never with more rights, and its changes carry its name.
- A public form shows and takes only its own questions, and a public link shows what `flatView` gives. Workflows and change
  webhooks send only to hosts in `SEND_TO`, and synced tables read only from those. Only pages that `mayBeFramed` names can
  be inside other sites.
- What goes into a base, its history or to an agent stays English: names of new things, the second argument of `act`, and
  refusals.
- Tests check what a user or an agent can see. `stock.ts` has a base with something of everything, `crew.ts` the people.
- Name a test in the catalogue only if it fails when the entry breaks. Break it once to find out.
- When a test or a rule looks wrong, or after three tries that failed, stop and say so in the pull request. Do not change
  the check.
- A bug fix starts with a test that fails without it. Commits read `type(scope): subject`.
- Releases are plain numbers. Raise the version in every `package.json`, write what changed for users in `CHANGELOG.md`,
  merge, and publish a release with the tag `v0.10.0`. The workflow attaches the app.
- `scripts/standard.mjs` and `.github/workflows/guard.yml` are copies from agent-kit. Change them there.
