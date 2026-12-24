import { type Base, cell, colorsIn, type Field, type Row, summaryIn, type Table, type View } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { CellShow, isRight } from '../../cells/show.tsx'
import { say } from '../../words/say.ts'
import { widthOf } from '../views/grid.tsx'
import { GroupName } from '../views/grid-group.tsx'
import { GroupSum } from '../views/grid-sums.tsx'
import { fieldsShown, inPages, type Paper, paperLines } from './paper.ts'

interface Printed {
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly rows: readonly Row[]
}
/** Letters on paper are smaller than on the screen, and so can fields be. */
const smaller = 0.7
/** What is too wide for one page goes on more of them, each with the names of the records again. */
export function PrintedGrid({ paper, ...grid }: Printed & { readonly paper: Paper }): ReactNode {
  const { table, view } = grid,
    [first, ...others] = fieldsShown(table, view)
  if (first === undefined) return null
  const wide = (field: Field) => widthOf(view, field) * smaller,
    parts = inPages(others, wide, paper.width - numberWidth - wide(first))
  return (parts.length === 0 ? [[]] : parts).map((part) => (
    <PrintedPart key={part[0]?.id ?? ''} {...grid} fields={[first, ...part]} />
  ))
}
const numberWidth = 34
/** A real table, so that its headings come again on every page and no record is cut in two. */
function PrintedPart({ base, table, view, rows, fields }: Printed & { readonly fields: readonly Field[] }): ReactNode {
  const [first, ...others] = fields,
    whole = fields.reduce((sum, field) => sum + widthOf(view, field), 0),
    colorOf = colorsIn(base, table, view)
  if (first === undefined) return null
  const sum = (field: (typeof fields)[number], of: readonly Row[]) => (
    <GroupSum base={base} table={table} view={view} rows={of} field={field} />
  )
  return (
    <table className="at-print-grid">
      <colgroup>
        <col style={{ width: numberWidth }} />
        {fields.map((field) => (
          <col key={field.id} style={{ width: `${(widthOf(view, field) / whole) * 100}%` }} />
        ))}
      </colgroup>
      <thead>
        <tr>
          <th scope="col" aria-label={say('Number')} />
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
            <th scope="row">{say('All')}</th>
            {fields.map((field) => (
              <td key={field.id}>{sum(field, rows)}</td>
            ))}
          </tr>
        )}
      </tbody>
    </table>
  )
}
