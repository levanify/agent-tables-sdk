import { type Base, cell, fieldsOf, nameOf, type Row, type Table } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { CellShow } from '../../cells/show.tsx'
import { countText } from './paper.ts'
import { Printing } from './printing.tsx'

/** Prints records with all of their fields, each on a page of its own. */
export function PrintRecords({
  base,
  table,
  rows,
  close,
}: {
  readonly base: Base
  readonly table: Table
  readonly rows: readonly Row[]
  readonly close: () => void
}): ReactNode {
  const fields = fieldsOf(table),
    [only] = rows,
    isOne = rows.length === 1 && only !== undefined
  return (
    <Printing
      title={isOne ? nameOf(base, table, only.id) : table.name}
      about={isOne ? table.name : countText(rows.length)}
      start="portrait"
      count={rows.length}
      fields={fields}
      shown={fields}
      close={close}
    >
      {(_paper, picked) => <PrintedRecords base={base} table={table} rows={rows} fields={picked} />}
    </Printing>
  )
}
export function PrintedRecords({
  base,
  table,
  rows,
  fields: picked,
}: {
  readonly base: Base
  readonly table: Table
  readonly rows: readonly Row[]
  readonly fields: ReadonlySet<string>
}): ReactNode {
  const fields = fieldsOf(table).filter(({ id }, at) => at === 0 || picked.has(id))
  return rows.map((row) => (
    <article key={row.id} className="at-print-record">
      {rows.length === 1 ? null : <h2>{nameOf(base, table, row.id)}</h2>}
      <dl>
        {fields.map((field) => {
          const value = cell(base, table, row, field)
          return (
            <div key={field.id}>
              <dt>{field.name}</dt>
              <dd>
                {value === undefined && field.kind !== 'checkbox' ? (
                  '–'
                ) : (
                  <CellShow base={base} table={table} field={field} value={value} isOpen />
                )}
              </dd>
            </div>
          )
        })}
      </dl>
    </article>
  ))
}
