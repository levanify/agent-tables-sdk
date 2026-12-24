import type { RawEdit, Row, Table, View } from '@agent-tables/engine'
import { type KeyboardEvent, useRef, useState } from 'react'
import { useMayWrite } from '../../cells/base-now.ts'
import type { Act } from '../../cells/input.tsx'
import { type Dates, type Part, reshaped } from './days.ts'
import { focusSoon } from './focus-soon.ts'

/** Where in time the pointer is, in minutes. Undefined is a place that means nothing here. */
export type Spot = (pointer: { readonly clientX: number; readonly clientY: number }) => number | undefined
/** How many minutes an arrow key moves: sideways, and up or down. */
export interface Steps {
  readonly side: number
  readonly up?: number
  /** The pointer moves by whole steps of this. */
  readonly grain: number
}
interface Drag {
  readonly row: string
  readonly part: Part
  readonly by: number
}
/** A hand is never quite still. Less than this many pixels is a click. */
const stillness = 4
export interface TimeDrag {
  readonly mayMove: boolean
  /** Whether there is an end that can be pulled. */
  readonly mayStretch: boolean
  /** The records as they would be if the pointer let go now. */
  readonly rows: readonly Row[]
  /** What makes a bar move. A child with `data-part` moves only that end. */
  readonly hold: (row: Row, spot: Spot, steps: Steps, open: () => void) => HoldProps
}
type HoldProps = Pick<React.ComponentProps<'button'>, 'onPointerDown' | 'onClick' | 'onKeyDown'>
export const dragKeys = 'Alt with the arrow keys moves it. Shift with the arrow keys moves its end, and both its start.'
const arrows: Readonly<Record<string, readonly [side: number, up: number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

/** Moving records in time and pulling their ends, with the pointer and with keys. */
export function useTimeDrag({
  act,
  table,
  view,
  rows,
  mayEdit,
  moved,
}: {
  readonly act: Act
  readonly table: Table
  readonly view: View
  readonly rows: readonly Row[]
  readonly mayEdit: boolean
  /** Told after a move with a key, so the screen can follow. */
  readonly moved?: (dates: Dates) => void
}): TimeDrag {
  const [drag, setDrag] = useState<Drag>(),
    /** The browser sends a click after a drag too. */
    wasDragged = useRef(false),
    mayWrite = useMayWrite()
  const start = table.fields[view.start ?? ''],
    end = table.fields[view.end ?? '']
  const mayMove =
      mayEdit &&
      start?.kind === 'date' &&
      mayWrite(table, start) &&
      (end === undefined || (end.kind === 'date' && mayWrite(table, end))),
    mayStretch = mayMove && end !== undefined
  const after = (row: Row, part: Part, by: number): Dates => {
    const at = (id: string | undefined) => {
      const value = row.values[id ?? '']
      return typeof value === 'string' ? value : undefined
    }
    return reshaped({ start: at(start?.id), end: at(end?.id) }, part, by, view.kind === 'gantt' && view.workdays)
  }
  const valuesOf = (dates: Dates): Record<string, string> => ({
    ...(start === undefined || dates.start === undefined ? {} : { [start.id]: dates.start }),
    ...(end === undefined || dates.end === undefined ? {} : { [end.id]: dates.end }),
  })
  const save = (row: Row, part: Part, by: number): Dates | undefined => {
    const dates = after(row, part, by),
      edits: readonly RawEdit[] = [
        { edit: 'setValues', table: table.id, records: [{ id: row.id, values: valuesOf(dates) }] },
      ]
    return act(edits, part === 'all' ? 'Move in time' : part === 'end' ? 'Change the end' : 'Change the start')
      ? dates
      : undefined
  }
  const shown =
    drag === undefined || drag.by === 0
      ? rows
      : rows.map((row) =>
          row.id === drag.row
            ? { ...row, values: { ...row.values, ...valuesOf(after(row, drag.part, drag.by)) } }
            : row,
        )
  return {
    mayMove,
    mayStretch,
    rows: shown,
    hold: (row, spot, { side, up = 0, grain }, open) => ({
      onPointerDown: (event) => {
        wasDragged.current = false
        if (!mayMove || event.button !== 0) return
        const from = spot(event),
          held = event.target instanceof HTMLElement ? event.target.getAttribute('data-part') : null,
          part: Part = held === 'start' || held === 'end' ? held : 'all'
        if (from === undefined) return
        const { clientX, clientY, pointerId } = event,
          listening = new AbortController(),
          { signal } = listening
        let by = 0
        const stop = () => {
          listening.abort()
          setDrag(undefined)
        }
        // The window listens, because a record that comes into another week or day is drawn by another button.
        window.addEventListener(
          'pointermove',
          (move) => {
            if (move.pointerId !== pointerId) return
            if (by === 0 && Math.hypot(move.clientX - clientX, move.clientY - clientY) < stillness) return
            const now = spot(move),
              next = now === undefined ? by : Math.round((now - from) / grain) * grain
            if (next === by) return
            by = next
            setDrag({ row: row.id, part, by })
          },
          { signal },
        )
        window.addEventListener(
          'pointerup',
          (up) => {
            if (up.pointerId !== pointerId) return
            stop()
            wasDragged.current = by !== 0
            if (by !== 0) save(row, part, by)
          },
          { signal },
        )
        window.addEventListener('pointercancel', stop, { signal })
        window.addEventListener('keydown', ({ key }) => key === 'Escape' && stop(), { signal })
      },
      onClick: (event) => {
        // The Enter key gives a click without a pointer.
        if (!wasDragged.current || event.detail === 0) open()
        wasDragged.current = false
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        const arrow = arrows[event.key],
          by = arrow === undefined ? 0 : arrow[0] * side + arrow[1] * up
        if (!(event.altKey || event.shiftKey) || event.metaKey || event.ctrlKey || by === 0 || !mayMove) return
        const part: Part = !event.shiftKey ? 'all' : event.altKey ? 'start' : 'end'
        event.preventDefault()
        if (part !== 'all' && !mayStretch) return
        const box = event.currentTarget.closest<HTMLElement>('[data-screen]'),
          dates = save(row, part, by)
        if (dates === undefined) return
        moved?.(dates)
        focusSoon(box, row.id)
      },
    }),
  }
}
