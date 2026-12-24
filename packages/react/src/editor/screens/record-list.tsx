import { type Base, cell, type Field, fieldsOf, nameOf, type Row, type Table } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { CellShow, isRight } from '../../cells/show.tsx'
import { Dialog } from '../../controls/dialog.tsx'
import { say, sayCount } from '../../words/say.ts'

export type OpenRecord = (table: string, record: string) => void
const mostListed = 200

/** Records as a plain table. The name of each one opens it. */
export function RecordList({
  base,
  table,
  rows,
  fields,
  most = mostListed,
  open,
}: {
  readonly base: Base
  readonly table: Table
  readonly rows: readonly Row[]
  /** The first few fields without it. */
  readonly fields?: readonly string[] | undefined
  readonly most?: number | undefined
  readonly open: OpenRecord | undefined
}): ReactNode {
  const [name, ...others] = fieldsOf(table)
  const shown: readonly Field[] =
    fields === undefined || fields.length === 0
      ? others.slice(0, 3)
      : fields.flatMap((id) => (id === name?.id ? [] : (table.fields[id] ?? [])))
  if (rows.length === 0) return <p className="ao-empty">{say('There are no records.')}</p>
  return (
    <div className="at-numbers at-records">
      <table>
        <thead>
          <tr>
            <th scope="col">{name?.name}</th>
            {shown.map((field) => (
              <th key={field.id} scope="col">
                {field.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, most).map((row) => (
            <tr key={row.id}>
              <th scope="row">
                {open === undefined ? (
                  nameOf(base, table, row.id)
                ) : (
                  <button type="button" className="ao-link-words" onClick={() => open(table.id, row.id)}>
                    {nameOf(base, table, row.id)}
                  </button>
                )}
              </th>
              {shown.map((field) => {
                const value = cell(base, table, row, field)
                return (
                  <td key={field.id} data-right={isRight(field, value)}>
                    <CellShow base={base} table={table} field={field} value={value} />
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length <= most ? null : (
        <p className="ao-quiet">{say('and {count} more', { count: rows.length - most })}</p>
      )}
    </div>
  )
}
/** The records behind one bar, point or number. */
export function RecordsDialog({
  title,
  base,
  table,
  rows,
  open,
  close,
}: {
  readonly title: string
  readonly base: Base
  readonly table: Table
  readonly rows: readonly Row[]
  readonly open: OpenRecord
  readonly close: () => void
}): ReactNode {
  return (
    <Dialog title={title} close={close} wide>
      <p className="ao-quiet">
        {sayCount(rows.length, '{count} record in {name}', '{count} records in {name}', { name: table.name })}
      </p>
      <RecordList
        base={base}
        table={table}
        // Somebody may have changed or deleted some since.
        rows={rows.flatMap(({ id }) => table.records[id] ?? [])}
        open={(of, record) => {
          close()
          open(of, record)
        }}
      />
    </Dialog>
  )
}
