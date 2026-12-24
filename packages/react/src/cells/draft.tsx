import { type Base, type Cell, canType, type Field, fieldsOf, type Json, type Table } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { Popup } from '../controls/popup.tsx'
import { IconPress } from '../controls/press.tsx'
import { say } from '../words/say.ts'
import { typed, ValueInput } from './input.tsx'
import { Picker } from './picker.tsx'
import { CellShow } from './show.tsx'

export type Draft = Readonly<Record<string, Json>>
/** A kept value as somebody would type it, so that it can be changed on every key. */
export const drafted = (field: Field, value: Json): Json =>
  field.kind === 'number' || field.kind === 'duration' ? typed(field, value as Cell) : value
/** Files are added to a record itself, because each one goes to the server at once. */
export const canDraft = (table: Table): readonly Field[] =>
  fieldsOf(table).filter((field) => canType(field) && field.kind !== 'files')

/** One value in a dialog, kept there until the dialog is done. */
export function DraftValue({
  base,
  table,
  field,
  value,
  save,
}: {
  readonly base: Base
  readonly table: Table
  readonly field: Field
  readonly value: Json | undefined
  readonly save: (value: Json) => void
}): ReactNode {
  const [isOpen, setOpen] = useState(false)
  const cell = (value ?? undefined) as Cell
  if (field.kind !== 'link') return <ValueInput field={field} value={cell} save={save} isLive />
  const close = () => setOpen(false)
  return (
    <span className="at-anchor at-pick">
      <button
        type="button"
        className="ao-input"
        aria-label={say('Change {name}', { name: field.name })}
        onClick={() => setOpen(true)}
      >
        {!Array.isArray(cell) || cell.length === 0 ? (
          <span className="ao-quiet">{say('Choose')}</span>
        ) : (
          <CellShow base={base} table={table} field={field} value={cell} />
        )}
      </button>
      {isOpen ? (
        <Popup says={field.name} close={close}>
          <Picker base={base} field={field} value={cell} pick={(ids) => save([...ids])} done={close} />
        </Popup>
      ) : null}
    </span>
  )
}
/** Values for some of the fields of a table, one line for each. */
export function DraftValues({
  base,
  table,
  values,
  change,
}: {
  readonly base: Base
  readonly table: Table
  readonly values: Draft
  readonly change: (values: Draft) => void
}): ReactNode {
  const fields = canDraft(table)
  return (
    <>
      {fields
        .filter(({ id }) => id in values)
        .map((field) => (
          <div key={field.id} className="at-draft">
            <span className="at-cut">{field.name}</span>
            <DraftValue
              base={base}
              table={table}
              field={field}
              value={values[field.id]}
              save={(value) => change({ ...values, [field.id]: value })}
            />
            <IconPress
              icon="close"
              says={say('Leave out {name}', { name: field.name })}
              onPress={() => change(Object.fromEntries(Object.entries(values).filter(([id]) => id !== field.id)))}
            />
          </div>
        ))}
      {fields.every(({ id }) => id in values) ? null : (
        <select
          className="ao-input"
          aria-label={say('Add a value for {name}', { name: table.name })}
          value=""
          onChange={(event) => {
            const field = table.fields[event.currentTarget.value]
            if (field !== undefined) change({ ...values, [field.id]: field.kind === 'checkbox' ? true : null })
          }}
        >
          <option value="">{say('Add a value')}</option>
          {fields
            .filter(({ id }) => !(id in values))
            .map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
        </select>
      )}
    </>
  )
}
