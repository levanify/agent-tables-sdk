// biome-ignore-all lint/a11y/useKeyWithClickEvents: the name in a card is a button that does the same.
import { type Base, cell, colorsIn, fieldsIn, nameOf, type Row, type Table, type View } from '@agent-tables/engine'
import type { DragEvent, KeyboardEvent, ReactNode } from 'react'
import { Cover } from '../../cells/files.tsx'
import { CellShow } from '../../cells/show.tsx'
import { say } from '../../words/say.ts'
import { isOnControl } from '../fields.ts'

/** A record as a card: its name, and the fields this view shows that are filled. */
export function Card({
  base,
  table,
  view,
  row,
  mayDrag,
  open,
  lane = '',
  drop,
  onKeyDown,
}: {
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly row: Row
  readonly mayDrag: boolean
  readonly open: (record: string) => void
  /** The lane it stands in, which goes along when it is dragged. */
  readonly lane?: string
  /** Where a card that is held over this one would go. */
  readonly drop?: 'before' | 'after' | undefined
  readonly onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void
}): ReactNode {
  const [, ...rest] = fieldsIn(table, view),
    cover = rest.find(({ id, kind }) => id === view.cover && kind === 'files'),
    colorOf = colorsIn(base, table, view),
    color = colorOf(row)
  const shown = rest
    .filter(({ id }) => !view.hidden.includes(id) && id !== view.group && id !== cover?.id)
    .flatMap((field) => {
      const value = cell(base, table, row, field)
      return value === undefined ? [] : [{ field, value }]
    })
  return (
    <article
      className="at-card"
      draggable={mayDrag}
      data-card={row.id}
      data-drop={drop}
      onDragStart={(event) => startDrag(event, 'record', `${row.id} ${lane}`)}
      onClick={(event) => {
        if (!isOnControl(event.target)) open(row.id)
      }}
    >
      {color === undefined ? null : <i className="at-mark" data-color={color} />}
      {cover === undefined ? null : <Cover value={row.values[cover.id]} />}
      <button
        type="button"
        className="at-card-name"
        data-record={row.id}
        onClick={() => open(row.id)}
        onKeyDown={onKeyDown}
        aria-description={onKeyDown === undefined ? undefined : say('Alt with the arrow keys moves this card')}
      >
        {nameOf(base, table, row.id)}
      </button>
      {shown.map(({ field, value }) => (
        <div key={field.id} className="at-card-field">
          <span className="ao-quiet">{field.name}</span>
          <span className="at-cut" data-color={colorOf(row, field.id)}>
            <CellShow base={base} table={table} field={field} value={value} />
          </span>
        </div>
      ))}
    </article>
  )
}
type Dragged = 'record' | 'lane'
const typeOf = (what: Dragged) => `application/x-${what}`
export const startDrag = (event: DragEvent, what: Dragged, id: string): void => {
  event.stopPropagation()
  event.dataTransfer.setData(typeOf(what), id)
  event.dataTransfer.effectAllowed = 'move'
}
/** Lets something be dropped here, and says whether it can. */
export function allowDrop(event: DragEvent, what: Dragged): boolean {
  const fits = event.dataTransfer.types.includes(typeOf(what))
  if (fits) event.preventDefault()
  return fits
}
export function dropped(event: DragEvent, what: Dragged): string | undefined {
  const id = event.dataTransfer.getData(typeOf(what))
  if (id === '') return undefined
  event.preventDefault()
  return id
}
