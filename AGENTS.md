# Working on Agent Tables

```sh
pnpm install
pnpm dev      # http://localhost:4500
pnpm check    # lint, types and tests: run this before you finish
```

## Where things go

| To add | Start in |
| --- | --- |
| A kind of field | `packages/engine/src/model.ts` and `values.ts`, then `packages/react/src/cells` |
| An edit | `packages/engine/src/edits`, listed in `packages/engine/src/edits/all.ts` |
| A function for formulas | `packages/engine/src/functions` |
| Something an agent or a program can do | `packages/server/src/actions.ts`. MCP, HTTP and OpenAPI are made from that list |
| Something only a person can do in the browser | `packages/server/src/http.ts` |
| Something people are told about | `packages/engine/src/inbox.ts` and `packages/server/src/news.ts` |
| A view | `packages/react/src/editor/views` |
| A page | `app/src/page` |
| A language | `packages/react/src/words`, with its name in `languages.ts`. The texts to translate are in `en.json` there |
| An extension that comes with the app | `app/src/extensions`, with only what [docs/extensions.md](docs/extensions.md) names |

## Rules

- A base changes only through edits. Edits are pure: the same edit on the same base gives the same base
  everywhere, IDs included, so the page can show a change before the server has it.
- A base is one tree that is never changed in place. A change is a list of places with their new values,
  which is what makes undo, history and clashes work for every edit without code of its own.
- Every edit has an example that agents see. A test checks that it fits the input.
- A refusal is a value (`Refusal`) with a reason a person can act on. Exceptions are for bugs.
- Who somebody is comes from `People` of `@agent-access/client`, and nothing here has accounts. What that lets them do is
  decided in `bases.ts`, with `people.ts`. `crowd.ts` keeps what was last heard of everybody else, for what runs when
  nobody asks. Hiding a button is not a check.
- `bases.open` gives a base as its person sees it. What that is stands in `sight.ts` and `access.ts` of the
  engine. Read the whole base only for work that nobody gets to see.
- What a person can do on the page, an agent can do too, through `actions.ts`. Only giving people access, deleting a
  base, signing in and connecting agents stay on the page.
- An agent acts as its person, never with more rights, and its changes carry its name.
- A public form shows and takes only its own questions. Workflows and change webhooks send only to hosts in
  `SEND_TO`, and synced tables read only from those.
- A public link shows what `flatView` gives, and nothing else of the base. Whether somebody may share or sync
  from a base is asked in `passing-on.ts`. Only pages that `mayBeFramed` names can be inside other sites.
- No `useEffect`. Load data through `app/src/page/resource.ts`.
- Every text that people read goes through `say` or `sayCount`, inside a function, as one whole sentence with
  `{places}` in it. Run `pnpm words` after a change. What goes into a base, its history or to an agent stays
  English: names of new things, the second argument of `act`, and refusals.
- Stored data outlives the code. Add a step to `store.ts` for a new column; never edit an old step.
- Tests check what a user or an agent can see. `crew.ts` gives them people.
