# Extensions

If you put the editor in your own app, you can add to it without changing it. An extension is a plain
object with React components in it. Give the editor a list of them:

```tsx
import { BaseEditor, MemoryBase } from '@agent-tables/react'
import { tickAll } from './tick-all.tsx'

const base = new MemoryBase(),
  extensions = [tickAll]

export const Tables = () => <BaseEditor host={base} extensions={extensions} />
```

An extension is code of your app. It runs with the rights of the person who has the page open, so add
only what you trust. Nobody can add one from inside a base.

## A complete example

This file is `app/src/extensions/example.tsx`. A test runs it, so it works as it stands here.

```tsx
import { cell, fieldsOf, nameOf, textOf } from '@agent-tables/engine'
import { type Extension, type ExtensionProps, Press, type RecordPanelProps } from '@agent-tables/react'

/** In the panel beside the page: ticks a checkbox for all chosen records at once. */
function TickAll({ base, table, chosen, edit }: ExtensionProps) {
  const boxes = table === undefined ? [] : fieldsOf(table).filter(({ kind }) => kind === 'checkbox')
  if (table === undefined || boxes.length === 0) return <p>Open a table that has a checkbox.</p>
  if (chosen.length === 0) return <p>Choose some records in the grid first.</p>
  return (
    <>
      <ul>
        {chosen.map(({ id }) => (
          <li key={id}>{nameOf(base, table, id)}</li>
        ))}
      </ul>
      {boxes.map((box) => (
        <Press
          key={box.id}
          says={`Tick ${box.name}`}
          onPress={() =>
            edit(
              [
                {
                  edit: 'setValues',
                  table: table.id,
                  records: chosen.map(({ id }) => ({ id, values: { [box.id]: true } })),
                },
              ],
              `Tick ${box.name}`,
            )
          }
        />
      ))}
    </>
  )
}

/** Below the fields of a record: how much of it is filled. */
function HowFull({ base, table, row }: RecordPanelProps) {
  const fields = fieldsOf(table),
    filled = fields.filter((field) => cell(base, table, row, field) !== undefined)
  return <p>{`${filled.length} of ${fields.length} fields are filled`}</p>
}

export const tickAll: Extension = {
  id: 'my-company-tick-all',
  name: 'Tick all',
  icon: 'check',
  about: 'Ticks a checkbox for all chosen records.',
  panel: TickAll,
  recordPanel: HowFull,
  cellAction: {
    says: 'Copy',
    fits: ({ value }) => value !== undefined,
    run: async ({ base, table, field, value, say }) => {
      await navigator.clipboard.writeText(textOf(base, field, value, table))
      say(`Copied ${field.name}`)
    },
  },
}
```

## What an extension can have

| Part | Where it shows |
| --- | --- |
| `id` | Nowhere. It has to stay the same for ever, because dashboards refer to it. Start it with your own name |
| `name`, `icon`, `about` | In the list of extensions, and on the buttons |
| `panel` | In a panel beside the page, opened with the button above the tables |
| `recordPanel` | Below the fields of a record that is open |
| `view` | As one more tab beside the views of a table. It shows the records of the view that was open, with its filter and order |
| `widget` | On a page, once somebody adds it there. `BaseApp` takes `extensions` too, and draws it in the app |
| `cellAction` | As a button below the grid while one cell is chosen |

Each part is optional.

## What a component gets

| Prop | |
| --- | --- |
| `base` | The base as this person sees it. Read it with the functions of `@agent-tables/engine`, such as `cell`, `fieldsOf` and `nameOf`. Never change it in place |
| `role`, `me` | What this person may do, and who they are |
| `mayWrite(table, field)`, `mayBuild` | Whether they can write in a field, and whether they can change tables, fields and shared views. Ask these and not `role`: an owner can keep some fields from editors |
| `table`, `view` | What is on the screen. Undefined on a page, a form or a workflow |
| `rows` | The records of that view that pass its filter, in its order |
| `chosen` | The records chosen in the grid, or the one that is open |
| `edit(edits, says)` | Makes edits, all or none, as one step that can be undone. `says` is what the history shows. It gives false if they were refused, and has then told the person why |
| `say(message)` | Shows a message |
| `open(table, record)` | Opens a record, by the IDs |

`recordPanel` also gets `row`. `widget` also gets `title` and `text`, which is what somebody wrote in the
widget, so it can hold settings. A cell action gets `table`, `row`, `field` and `value`, and may be `async`.

The edits are the same ones that agents make. `list_edits` of the server has all of them with an example.

## Good to know

- An extension that breaks shows a message in its own place. The rest of the editor goes on.
- The server checks every edit again. An extension cannot do more than its person.
- The part in the panel starts anew when another table is opened. Other parts stay as long as they show.
- A widget of an extension is kept in the base as a text with the ID of the extension. An app without
  that extension shows the text instead.
- `Press` and `IconPress` are buttons that look like the ones of the editor. The styles `ao-field`,
  `ao-input`, `ao-quiet` and `ao-row` are there for forms.
- `say('Tidy {name}', { name })` of `@agent-tables/react` gives a text in the language of the page, and
  `sayCount(count, '{count} record', '{count} records')` one that changes with a count. Call them where the text
  is shown, or in a getter such as `get name()`, because the language is not known yet when your file is read.
- The app comes with two extensions made in this way: "Describe this table" and "Clean up text", in
  `app/src/extensions`.
