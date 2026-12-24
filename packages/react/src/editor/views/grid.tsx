// biome-ignore-all lint/a11y/useFocusableInteractive: focus stays on the grid, which names its active cell.
// biome-ignore-all lint/a11y/useKeyWithClickEvents: the grid itself handles the keys.
import {
  type Base,
  cell,
  type Field,
  fieldsOf,
  isWorkedOut,
  type Json,
  nameField,
  type Row,
  type Table,
  type View,
} from '@agent-tables/engine'
import { type ClipboardEvent, type KeyboardEvent, type ReactNode, useRef, useState } from 'react'
import type { Act } from '../../cells/input.tsx'
import { Icon } from '../../controls/icon.tsx'
import { type BaseHost, newId } from '../../host.ts'
import { changeView, startValues } from '../fields.ts'
import { copied, pasteEdits } from './clipboard.ts'
import { type After, GridCell } from './grid-cell.tsx'
import { GridFoot } from './grid-foot.tsx'
import { GridHead } from './grid-head.tsx'
import { boxOf, isIn, type Line, linesOf, type Spot, step } from './lines.ts'
import { useSeen } from './use-size.ts'

export const rowHeight = 34
export const edgeWidth = 64
const headHeight = 34
const extra = 8

export interface ViewProps {
  readonly host: BaseHost
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly rows: readonly Row[]
  readonly mayEdit: boolean
  readonly open: (record: string) => void
}
/** A cell by what it is, so it stays chosen when records move. */
interface Place {
  readonly row: string
  readonly field: string
  readonly group: string | undefined
}
export function Grid({ host, act, base, table, view, rows, mayEdit, open }: ViewProps): ReactNode {
  const [seen, watch, onScroll] = useSeen(),
    box = useRef<HTMLDivElement>(null)
  const [shut, setShut] = useState<readonly string[]>([]),
    [chosen, choose] = useState<{ readonly at: Place; readonly from: Place }>(),
    [writing, write] = useState<{ readonly at: Place; readonly start?: string }>(),
    [sizing, size] = useState<{ readonly field: string; readonly width: number }>()

  const all = fieldsOf(table),
    first = nameField(table)
  const fields = all.filter((field) => field === first || !view.hidden.includes(field.id)),
    widths = fields.map((field) => (sizing?.field === field.id ? sizing.width : widthOf(view, field)))
  const lines = linesOf(
    base,
    table,
    rows,
    view.group === undefined ? undefined : table.fields[view.group],
    shut,
    mayEdit,
  )

  const spotOf = (place: Place): Spot | undefined => {
    const column = fields.findIndex(({ id }) => id === place.field),
      line = lines.findIndex((one) => one.kind === 'row' && one.row.id === place.row && one.group === place.group)
    return column < 0 || line < 0 ? undefined : { line, column }
  }
  const at = chosen === undefined ? undefined : spotOf(chosen.at),
    from = chosen === undefined ? undefined : (spotOf(chosen.from) ?? at),
    range = at === undefined || from === undefined ? undefined : boxOf(at, from)
  const placeAt = ({ line, column }: Spot): Place | undefined => {
    const one = lines[line],
      field = fields[column]
    return one?.kind === 'row' && field !== undefined
      ? { row: one.row.id, field: field.id, group: one.group }
      : undefined
  }
  const inRange = range === undefined ? [] : lines.slice(range.top, range.bottom + 1)
  const pickedRows = inRange.flatMap((line) => (line.kind === 'row' ? [line.row] : [])),
    pickedFields = range === undefined ? [] : fields.slice(range.left, range.right + 1)

  const show = ({ line, column }: Spot) => {
    const grid = box.current
    if (grid === null) return
    const top = line * rowHeight,
      left = widths.slice(1, column).reduce((sum, width) => sum + width, 0),
      fixed = edgeWidth + (widths[0] ?? 0)
    if (top < grid.scrollTop) grid.scrollTop = top
    else if (top + rowHeight + headHeight > grid.scrollTop + grid.clientHeight)
      grid.scrollTop = top + rowHeight + headHeight - grid.clientHeight
    if (column === 0) return
    if (left < grid.scrollLeft) grid.scrollLeft = left
    else if (left + (widths[column] ?? 0) + fixed > grid.scrollLeft + grid.clientWidth)
      grid.scrollLeft = left + (widths[column] ?? 0) + fixed - grid.clientWidth
  }
  const go = (spot: Spot, isLonger = false) => {
    const next = placeAt(spot)
    if (next === undefined) return
    choose({ at: next, from: isLonger && chosen !== undefined ? chosen.from : next })
    show(spot)
  }
  const back = () => {
    write(undefined)
    box.current?.focus({ preventScroll: true })
  }
  const move = (after: After) => {
    if (at === undefined || after === 'stay' || after === 'leave') return
    if (after === 'down') go({ line: step(lines, at.line, 1), column: at.column })
    else
      go({ line: at.line, column: Math.max(0, Math.min(fields.length - 1, at.column + (after === 'right' ? 1 : -1))) })
  }
  const start = (place: Place, text?: string) => {
    const field = table.fields[place.field],
      row = table.records[place.row]
    if (!mayEdit || field === undefined || row === undefined || isWorkedOut(field)) return
    if (field.kind === 'checkbox') set(place, cell(base, table, row, field) !== true)
    else write({ at: place, ...(text === undefined ? {} : { start: text }) })
  }
  const set = (place: Place, value: Json) =>
    act(
      [{ edit: 'setValues', table: table.id, records: [{ id: place.row, values: { [place.field]: value } }] }],
      `Change ${table.fields[place.field]?.name ?? 'a value'}`,
    )
  const add = (group: string | undefined) => {
    const id = `r_${newId()}`,
      by = view.group === undefined ? undefined : table.fields[view.group]
    const values = startValues(table, view)
    if (by !== undefined && group !== undefined && group !== '' && !isWorkedOut(by))
      values[by.id] =
        by.kind === 'choices' || by.kind === 'link' ? [group] : by.kind === 'checkbox' ? group === 'true' : group
    if (!act([{ edit: 'addRecords', table: table.id, records: [{ id, values }] }], 'Add a record')) return
    if (first === undefined) return
    const place = { row: id, field: first.id, group }
    choose({ at: place, from: place })
    write({ at: place })
  }
  const clear = () => {
    const values = Object.fromEntries(pickedFields.filter((field) => !isWorkedOut(field)).map(({ id }) => [id, null]))
    if (Object.keys(values).length > 0 && pickedRows.length > 0)
      act(
        [{ edit: 'setValues', table: table.id, records: pickedRows.map(({ id }) => ({ id, values })) }],
        'Clear cells',
      )
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return
    const isBig = event.metaKey || event.ctrlKey
    if (at === undefined || chosen === undefined) {
      if (event.key.startsWith('Arrow')) go({ line: step(lines, -1, 1), column: 0 })
      return
    }
    const page = Math.max(1, Math.floor(seen.height / rowHeight) - 2)
    const spots: Readonly<Record<string, Spot>> = {
      ArrowDown: { line: step(lines, at.line, isBig ? lines.length : 1), column: at.column },
      ArrowUp: { line: step(lines, at.line, isBig ? -lines.length : -1), column: at.column },
      ArrowRight: { line: at.line, column: isBig ? fields.length - 1 : Math.min(at.column + 1, fields.length - 1) },
      ArrowLeft: { line: at.line, column: isBig ? 0 : Math.max(at.column - 1, 0) },
      PageDown: { line: step(lines, at.line, page), column: at.column },
      PageUp: { line: step(lines, at.line, -page), column: at.column },
      Home: { line: at.line, column: 0 },
      End: { line: at.line, column: fields.length - 1 },
    }
    const spot = spots[event.key]
    if (spot !== undefined) go(spot, event.shiftKey)
    else if (event.key === 'Tab') {
      const next = at.column + (event.shiftKey ? -1 : 1)
      // At either end, Tab leaves the grid as it does anywhere else.
      if (next < 0 || next >= fields.length) return
      go({ line: at.line, column: next })
    } else if (isBig && event.key.toLowerCase() === 'a') {
      const top = placeAt({ line: step(lines, -1, 1), column: 0 }),
        end = placeAt({ line: step(lines, 0, lines.length), column: fields.length - 1 })
      if (top !== undefined && end !== undefined) choose({ at: end, from: top })
    } else if (isBig || event.altKey) return
    else if (event.key === 'Enter' || event.key === 'F2') start(chosen.at)
    else if (event.key === ' ') open(chosen.at.row)
    else if (event.key === 'Backspace' || event.key === 'Delete') {
      if (mayEdit) clear()
    } else if (event.key === 'Escape') choose({ at: chosen.at, from: chosen.at })
    else if (event.key.length === 1 && table.fields[chosen.at.field]?.kind !== 'checkbox') start(chosen.at, event.key)
    else return
    event.preventDefault()
  }
  const copy = (event: ClipboardEvent, isCut: boolean) => {
    if (event.target !== event.currentTarget || pickedRows.length === 0) return
    event.preventDefault()
    event.clipboardData.setData('text/plain', copied(base, table, pickedRows, pickedFields))
    if (isCut && mayEdit) clear()
  }
  const paste = (event: ClipboardEvent) => {
    if (event.target !== event.currentTarget || range === undefined || !mayEdit) return
    event.preventDefault()
    const below = lines.slice(range.top).flatMap((line) => (line.kind === 'row' ? [line.row] : []))
    const edits = pasteEdits(
      table,
      event.clipboardData.getData('text/plain'),
      below,
      fields.slice(range.left),
      { rows: pickedRows.length, fields: pickedFields.length },
      startValues(table, view),
    )
    if (edits.length > 0) act(edits, 'Paste')
  }

  const top = Math.max(0, Math.floor(seen.top / rowHeight) - extra),
    bottom = Math.min(lines.length, Math.ceil((seen.top + seen.height) / rowHeight) + extra)
  const columns = columnsSeen(widths, seen.left, seen.width),
    whole = edgeWidth + widths.reduce((sum, width) => sum + width, 0) + (mayEdit ? 48 : 0)
  const isWhole = range !== undefined && range.left === 0 && range.right === fields.length - 1

  const cellOf = (line: Extract<Line, { kind: 'row' }>, lineAt: number, column: number) => {
    const field = fields[column]
    if (field === undefined) return null
    const place = { row: line.row.id, field: field.id, group: line.group },
      isAt = at?.line === lineAt && at.column === column
    const isWriting =
      writing !== undefined &&
      writing.at.row === place.row &&
      writing.at.field === place.field &&
      writing.at.group === place.group
    return (
      <div
        key={field.id}
        id={isAt ? `at-cell-${table.id}` : undefined}
        role="gridcell"
        aria-colindex={column + 2}
        aria-selected={range !== undefined && isIn(range, lineAt, column)}
        aria-readonly={!mayEdit || isWorkedOut(field)}
        className="at-cell"
        data-at={isAt}
        data-first={column === 0}
        style={{ width: widths[column], ...(column === 0 ? { left: edgeWidth } : {}) }}
        onPointerDown={(event) => {
          if (event.button !== 0 || isWriting || (event.target as Element).closest('a, button') !== null) return
          if (event.shiftKey && chosen !== undefined) choose({ at: place, from: chosen.from })
          else choose({ at: place, from: place })
          if (field.kind === 'checkbox' && !event.shiftKey && isAt) start(place)
        }}
        onPointerEnter={(event) => {
          if (event.buttons === 1 && chosen !== undefined && writing === undefined && sizing === undefined)
            choose({ at: place, from: chosen.from })
        }}
        onDoubleClick={() => {
          if (field.kind !== 'checkbox') start(place)
        }}
      >
        <GridCell
          host={host}
          act={act}
          base={base}
          table={table}
          row={line.row}
          field={field}
          writing={
            !isWriting
              ? undefined
              : {
                  start: writing.start,
                  close: back,
                  save: (value, after) => {
                    if (value !== undefined) set(place, value)
                    if (after === 'leave') write(undefined)
                    else back()
                    move(after)
                  },
                }
          }
        />
      </div>
    )
  }

  return (
    <>
      <div
        ref={(element) => {
          box.current = element
          return watch(element)
        }}
        className="at-grid"
        role="grid"
        aria-label={table.name}
        aria-rowcount={rows.length + 1}
        aria-colcount={fields.length + 1}
        aria-activedescendant={at === undefined ? undefined : `at-cell-${table.id}`}
        tabIndex={0}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        onCopy={(event) => copy(event, false)}
        onCut={(event) => copy(event, true)}
        onPaste={paste}
      >
        <div style={{ height: headHeight + lines.length * rowHeight + 40, width: whole }}>
          <GridHead
            act={act}
            base={base}
            table={table}
            view={view}
            fields={fields}
            widths={widths}
            columns={columns}
            mayEdit={mayEdit}
            size={size}
            sized={(field, width) => {
              act(
                [changeView(table, view, { widths: { ...view.widths, [field]: width } })],
                'Change the width of a column',
              )
              size(undefined)
            }}
          />
          {lines.slice(top, bottom).map((line, index) => {
            const lineAt = top + index,
              style = { top: headHeight + lineAt * rowHeight, width: whole }
            if (line.kind === 'group')
              return (
                <button
                  key={`group ${line.group.key}`}
                  type="button"
                  className="at-line at-group"
                  style={style}
                  aria-expanded={line.isOpen}
                  onClick={() =>
                    setShut(line.isOpen ? [...shut, line.group.key] : shut.filter((key) => key !== line.group.key))
                  }
                >
                  <span className="at-group-name">
                    <Icon name={line.isOpen ? 'down' : 'right'} />
                    {line.group.name || 'Blank'}
                    <span className="ao-quiet">{line.group.rows.length}</span>
                  </span>
                </button>
              )
            if (line.kind === 'add')
              return (
                <button
                  key={`add ${line.group ?? ''}`}
                  type="button"
                  className="at-line at-add"
                  style={style}
                  onClick={() => add(line.group)}
                >
                  <span className="at-group-name">
                    <Icon name="plus" />
                    Add a record
                  </span>
                </button>
              )
            const isPicked = isWhole && lineAt >= range.top && lineAt <= range.bottom
            return (
              <div
                key={`${line.group ?? ''} ${line.row.id}`}
                className="at-line"
                role="row"
                aria-rowindex={lineAt + 2}
                data-picked={isPicked}
                style={style}
                onDragOver={(event) => {
                  if (event.dataTransfer.types.includes('application/x-row')) event.preventDefault()
                }}
                onDrop={(event) => {
                  const id = event.dataTransfer.getData('application/x-row')
                  if (id === '' || id === line.row.id) return
                  event.preventDefault()
                  act([{ edit: 'moveRecords', table: table.id, records: [id], before: line.row.id }], 'Move a record')
                }}
              >
                <div
                  role="rowheader"
                  className="at-edge"
                  style={{ width: edgeWidth }}
                  draggable={mayEdit && view.sorts.length === 0 && view.group === undefined}
                  onDragStart={(event) => event.dataTransfer.setData('application/x-row', line.row.id)}
                  onClick={(event) => {
                    const end = placeAt({ line: lineAt, column: fields.length - 1 }),
                      begin = placeAt({ line: event.shiftKey && from !== undefined ? from.line : lineAt, column: 0 })
                    if (end !== undefined && begin !== undefined) choose({ at: end, from: begin })
                    box.current?.focus({ preventScroll: true })
                  }}
                >
                  <span className="at-number">{line.number}</span>
                  <button
                    type="button"
                    className="ao-press at-open"
                    title="Open (space)"
                    aria-label="Open this record"
                    tabIndex={-1}
                    onClick={(event) => {
                      event.stopPropagation()
                      open(line.row.id)
                    }}
                  >
                    <Icon name="expand" />
                  </button>
                </div>
                {cellOf(line, lineAt, 0)}
                <span style={{ width: columns.before, flex: 'none' }} />
                {Array.from({ length: columns.to - columns.from }, (_, index) =>
                  cellOf(line, lineAt, columns.from + index),
                )}
              </div>
            )
          })}
        </div>
      </div>
      <GridFoot
        base={base}
        table={table}
        count={rows.length}
        rows={pickedRows}
        fields={pickedFields}
        remove={
          mayEdit && isWhole && pickedRows.length > 0
            ? () => {
                if (
                  act(
                    [{ edit: 'deleteRecords', table: table.id, records: [...new Set(pickedRows.map(({ id }) => id))] }],
                    'Delete records',
                  )
                )
                  choose(undefined)
              }
            : undefined
        }
      />
    </>
  )
}
export const widthOf = (view: View, field: Field): number =>
  view.widths[field.id] ?? (field.kind === 'checkbox' || field.kind === 'rating' || field.kind === 'number' ? 120 : 180)
/** The columns on the screen. The first one always is, so it is not counted here. */
function columnsSeen(widths: readonly number[], left: number, width: number) {
  let x = 0,
    from = widths.length,
    to = 1,
    before = 0
  for (let at = 1; at < widths.length; at++) {
    const wide = widths[at] ?? 0
    if (x + wide >= left - 200 && x <= left + width) {
      if (from === widths.length) {
        from = at
        before = x
      }
      to = at + 1
    }
    x += wide
  }
  return { from: Math.min(from, to), to, before }
}
