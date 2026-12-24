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
