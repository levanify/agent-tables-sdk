import { type Base, type Cell, cell, fieldsOf, nameOf, type Table } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { useMayWrite } from '../../cells/base-now.ts'
import type { Act } from '../../cells/input.tsx'
import { CellShow } from '../../cells/show.tsx'
import { Dialog } from '../../controls/dialog.tsx'
import { say, sayCount } from '../../words/say.ts'

/** Makes one record of several, with a pick for each field in which they differ. */
export function Merge({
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
    rows = records.flatMap((id) => table.records[id] ?? [])
  const [keep, setKeep] = useState(rows[0]?.id ?? ''),
    [take, setTake] = useState<Readonly<Record<string, string>>>({})
  const stays = rows.find(({ id }) => id === keep) ?? rows[0]
  if (stays === undefined) return null
  // The record that stays comes first, so its own value is the one that is offered.
  const inTurn = [stays, ...rows.filter((row) => row !== stays)]
  const differing = fieldsOf(table).flatMap((field) => {
    if (!mayWrite(table, field) || field.kind === 'link') return []
    const values = new Map<string, { readonly record: string; readonly value: Cell }>()
    for (const row of inTurn) {
      const value = cell(base, table, row, field),
        key = JSON.stringify(value)
      if (value !== undefined && !values.has(key)) values.set(key, { record: row.id, value })
    }
    return values.size < 2 ? [] : [{ field, values: [...values.values()] }]
  })
  const said = (id: string) => `#${table.records[id]?.number} ${nameOf(base, table, id)}`
  return (
    <Dialog
      title={sayCount(rows.length, 'Merge {count} record', 'Merge {count} records')}
      wide
      close={close}
      doneSays={say('Merge')}
      done={() => {
        const picked = Object.fromEntries(
          differing.flatMap(({ field, values }) => {
            const from = values.find(({ record }) => record === take[field.id])
            return from === undefined ? [] : [[field.id, from.record]]
          }),
        )
        const edit = {
          edit: 'mergeRecords',
          table: table.id,
          keep: stays.id,
          records: rows.filter((row) => row !== stays).map(({ id }) => id),
          take: picked,
        }
        if (act([edit], `Merge ${rows.length} records`)) close()
      }}
    >
      <label className="ao-field">
        {say('The record that stays')}
        <select className="ao-input" value={stays.id} onChange={(event) => setKeep(event.currentTarget.value)}>
          {rows.map(({ id }) => (
            <option key={id} value={id}>
              {said(id)}
            </option>
          ))}
        </select>
      </label>
      {differing.map(({ field, values }) => {
        const chosen = values.find(({ record }) => record === take[field.id]) ?? values[0]
        return (
          <fieldset key={field.id} className="at-options at-ticks">
            <legend>{field.name}</legend>
            {values.map(({ record, value }) => (
              <label key={record}>
                <input
                  type="radio"
                  name={field.id}
                  checked={record === chosen?.record}
                  onChange={() => setTake({ ...take, [field.id]: record })}
                />
                <CellShow base={base} table={table} field={field} value={value} />
                <span className="ao-quiet">{said(record)}</span>
              </label>
            ))}
          </fieldset>
        )
      })}
      <p className="ao-quiet">
        {differing.length === 0 ? `${say('The records have no values that differ.')} ` : null}
        {say('All links and comments are kept. The other records are deleted, and you can undo this.')}
      </p>
    </Dialog>
  )
}
