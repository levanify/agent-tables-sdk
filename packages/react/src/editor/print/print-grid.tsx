import { type Base, cell, colorsIn, type Row, summaryIn, type Table, type View } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { CellShow, isRight } from '../../cells/show.tsx'
import { widthOf } from '../views/grid.tsx'
import { GroupName } from '../views/grid-group.tsx'
import { GroupSum } from '../views/grid-sums.tsx'
import { fieldsShown, paperLines } from './paper.ts'

/** A grid as a real table, so that its headings come again on every page and no record is cut in two. */
export function PrintedGrid({
  base,
  table,
  view,
  rows,
}: {
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly rows: readonly Row[]
}): ReactNode {
  const fields = fieldsShown(table, view),
    [first, ...others] = fields,
    whole = fields.reduce((sum, field) => sum + widthOf(view, field), 0),
    colorOf = colorsIn(base, table, view)
  if (first === undefined) return null
  const sum = (field: (typeof fields)[number], of: readonly Row[]) => (
    <GroupSum base={base} table={table} view={view} rows={of} field={field} />
  )
  return (
    <table className="at-print-grid">
      <colgroup>
        <col style={{ width: 34 }} />
        {fields.map((field) => (
          <col key={field.id} style={{ width: `${(widthOf(view, field) / whole) * 100}%` }} />
        ))}
      </colgroup>
      <thead>
        <tr>
          <th scope="col" aria-label="Number" />
          {fields.map(({ id, name }) => (
            <th key={id} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {paperLines(base, table, view, rows).map((line) =>
          line.kind === 'add' ? null : line.kind === 'group' ? (
            <tr key={line.group.path} className="at-print-group">
              <th colSpan={2} scope="colgroup" style={{ paddingInlineStart: 6 + line.level * 14 }}>
                <GroupName group={line.group} />
                {sum(first, line.group.rows)}
              </th>
              {others.map((field) => (
                <td key={field.id}>{sum(field, line.group.rows)}</td>
              ))}
            </tr>
          ) : (
            <tr key={`${line.group ?? ''} ${line.row.id}`}>
              <td className="ao-quiet">
                <i className="at-mark" data-color={colorOf(line.row)} />
                {line.number}
              </td>
              {fields.map((field) => {
                const value = cell(base, table, line.row, field)
                return (
                  <td key={field.id} data-color={colorOf(line.row, field.id)} data-right={isRight(field, value)}>
                    <CellShow base={base} table={table} field={field} value={value} />
                  </td>
                )
              })}
            </tr>
          ),
        )}
        {fields.every((field) => summaryIn(base, table, view, field) === undefined) ? null : (
          <tr className="at-print-group">
            <th scope="row">All</th>
            {fields.map((field) => (
              <td key={field.id}>{sum(field, rows)}</td>
            ))}
          </tr>
        )}
      </tbody>
    </table>
  )
}
