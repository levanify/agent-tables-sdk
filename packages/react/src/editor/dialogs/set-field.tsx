import { type Base, type Json, settingEdits, type Table } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { useMayWrite } from '../../cells/base-now.ts'
import { canDraft, DraftValue } from '../../cells/draft.tsx'
import type { Act } from '../../cells/input.tsx'
import { Dialog } from '../../controls/dialog.tsx'
import { say, sayCount } from '../../words/say.ts'

/** Writes one value in one field of many records. */
export function SetField({
  act,
  base,
  table,
  records,
  close,
}: {
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly records: readonly string[]
  readonly close: () => void
}): ReactNode {
  const mayWrite = useMayWrite(),
    fields = canDraft(table).filter((field) => mayWrite(table, field))
  const [chosen, choose] = useState(''),
    [value, setValue] = useState<Json>(null)
  const field = fields.find(({ id }) => id === chosen) ?? fields[0]
  if (field === undefined) return null
  const many = `${records.length.toLocaleString('en-US')} ${records.length === 1 ? 'record' : 'records'}`,
    isBlank = value === null || value === '' || value === false || (Array.isArray(value) && value.length === 0)
  return (
    <Dialog
      title={sayCount(records.length, 'Set a field of {count} record', 'Set a field of {count} records')}
      close={close}
      doneSays={isBlank && field.kind !== 'checkbox' ? say('Make blank') : say('Set')}
      done={() => {
        const rows = records.map((id) => ({ id, values: { [field.id]: value } }))
        if (act(settingEdits(table.id, rows), `Set ${field.name} of ${many}`)) close()
      }}
    >
      <label className="ao-field">
        {say('Field')}
        <select
          className="ao-input"
          value={field.id}
          onChange={(event) => {
            choose(event.currentTarget.value)
            setValue(null)
          }}
        >
          {fields.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className="ao-field">
        {say('New value')}
        <DraftValue key={field.id} base={base} table={table} field={field} value={value} save={setValue} />
      </div>
    </Dialog>
  )
}
