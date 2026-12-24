// biome-ignore-all lint/a11y/useKeyWithClickEvents: the name in a card is a button that does the same.
import { type Base, cell, fieldsOf, nameOf, type Row, type Table, type View } from '@agent-tables/engine'
import type { DragEvent, ReactNode } from 'react'
import { CellShow } from '../../cells/show.tsx'
import { isOnControl } from '../fields.ts'

/** A record as a card: its name, and the fields this view shows that are filled. */
export function Card({
  base,
  table,
  view,
  row,
  mayDrag,
  open,
  drop,
}: {
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly row: Row
  readonly mayDrag: boolean
  readonly open: (record: string) => void
  /** Another record was dropped on this one. */
  readonly drop?: (record: string) => void
}): ReactNode {
  const [, ...rest] = fieldsOf(table)
  const shown = rest
    .filter(({ id }) => !view.hidden.includes(id) && id !== view.group)
    .flatMap((field) => {
      const value = cell(base, table, row, field)
      return value === undefined ? [] : [{ field, value }]
    })
    .slice(0, 8)
  return (
    <article
      className="at-card"
      draggable={mayDrag}
      onDragStart={(event) => startDrag(event, row.id)}
      onDragOver={drop === undefined ? undefined : allowDrop}
      onDrop={
        drop === undefined
          ? undefined
          : (event) => {
              const id = dropped(event)
              if (id === undefined || id === row.id) return
              event.stopPropagation()
              drop(id)
            }
      }
      onClick={(event) => {
        if (!isOnControl(event.target)) open(row.id)
      }}
    >
      <button type="button" className="at-card-name" onClick={() => open(row.id)}>
        {nameOf(base, table, row.id)}
      </button>
      {shown.map(({ field, value }) => (
        <div key={field.id} className="at-card-field">
          <span className="ao-quiet">{field.name}</span>
          <span className="at-cut">
            <CellShow base={base} table={table} field={field} value={value} />
          </span>
        </div>
      ))}
    </article>
  )
}
const kind = 'application/x-record'
export const startDrag = (event: DragEvent, record: string): void => {
  event.dataTransfer.setData(kind, record)
  event.dataTransfer.effectAllowed = 'move'
}
export const allowDrop = (event: DragEvent): void => {
  if (event.dataTransfer.types.includes(kind)) event.preventDefault()
}
export function dropped(event: DragEvent): string | undefined {
  const id = event.dataTransfer.getData(kind)
  if (id === '') return undefined
  event.preventDefault()
  return id
}
