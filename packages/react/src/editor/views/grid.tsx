import {
  type Base,
  type Branch,
  cell,
  colorsIn,
  type Field,
  fieldsIn,
  isList,
  type Json,
  nameField,
  type Row,
  safeAddress,
  type Table,
  type View,
} from '@agent-tables/engine'
import {
  type ClipboardEvent,
  type CSSProperties,
  Fragment,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useContext,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import { useMayBuild, useMayWrite } from '../../cells/base-now.ts'
import { addFiles } from '../../cells/files-input.tsx'
import type { Act } from '../../cells/input.tsx'
import { Icon } from '../../controls/icon.tsx'
import { CellActions, ExtensionsHere } from '../../extensions/extension.tsx'
import { type BaseHost, newId } from '../../host.ts'
import { say } from '../../words/say.ts'
import { changeView, startValues } from '../fields.ts'
import type { Paper } from '../print/paper.ts'
import { useTell } from '../state.ts'
import { AddFromTemplate } from './add-from-template.tsx'
import { copied, pasteEdits } from './clipboard.ts'
import { fillBox, fillEdits } from './fill.ts'
import { nextSpot, spotsOf } from './find.ts'
import { type Find, FindBar } from './find-bar.tsx'
import { type After, GridCell } from './grid-cell.tsx'
import { GridFoot } from './grid-foot.tsx'
import { GroupHeading } from './grid-group.tsx'
import { GridHead } from './grid-head.tsx'
import { ColumnSum } from './grid-sums.tsx'
import {
  type Box,
  boxOf,
  columnsOf,
  drawn,
  edgeWidth,
  isIn,
  type Line,
  leftOf,
  lineAt as lineAtHeight,
  lineHeight,
  rowSizes,
  type Spot,
  step,
} from './lines.ts'
import type { Look } from './look.ts'
import { RowActions } from './row-actions.tsx'
import { useLines } from './use-lines.ts'
import { useSeen } from './use-size.ts'

/** Typing a letter does not start writing in these. */
const untyped: readonly string[] = ['checkbox', 'signature']
const headHeight = lineHeight,
  extra = 270

export interface ViewProps {
  readonly host: BaseHost
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly rows: readonly Row[]
  readonly mayEdit: boolean
  /** Whether this person can change the view itself. */
  readonly mayArrange: boolean
  /** Opens a record, of this table if no other is named. */
  readonly open: (record: string, table?: string) => void
  readonly look: Look
  readonly setLook: (look: Look) => void
  /** The page it is printed on. Then it shows all there is, without anything to press. */
  readonly paper?: Paper | undefined
  /** Only the grid finds one match after the other. */
  readonly find?: Find
}
/** A cell by what it is, so it stays chosen when records move. */
interface Place {
  readonly row: string
  readonly field: string
  readonly group: string | undefined
}
interface Chosen {
  readonly at: Place
  readonly from: Place
}
export function Grid({
  host,
  act,
  base,
  table,
  view,
  rows,
  mayEdit,
  mayArrange: isTheirs,
  open,
  find,
}: ViewProps): ReactNode {
  const [seen, watch, onScroll] = useSeen(),
    box = useRef<HTMLDivElement>(null)
  const hasExtensions = useContext(ExtensionsHere) !== undefined,
    tell = useTell(),
    [chosen, setChosen] = useState<Chosen>(),
    [writing, write] = useState<{ readonly at: Place; readonly start?: string }>(),
    [sizing, size] = useState<{ readonly field: string; readonly width: number }>(),
    /** How far the chosen cells are being continued. Nothing is written until that ends. */
    [filling, fillTo] = useState<Spot>(),
    mayWrite = useMayWrite(),
    mayBuild = useMayBuild()

  const first = nameField(table),
    mayArrange = isTheirs && view.locked !== true,
    // A table that is filled from elsewhere gets and loses its records there.
    mayAdd = mayEdit && table.source === undefined
  const fields = fieldsIn(table, view).filter((field) => field === first || !view.hidden.includes(field.id)),
    widths = fields.map((field) => (sizing?.field === field.id ? sizing.width : widthOf(view, field)))
  const { lines, tops, isGrouped, toggle, shutAll } = useLines(base, table, view, rows, mayAdd)
  const { high, text: textLines } = rowSizes[view.rowHeight ?? 'short'],
    whole = tops.at(-1) ?? 0,
    hasSums = mayArrange || Object.keys(view.summaries ?? {}).length > 0,
    sumsHeight = hasSums ? lineHeight : 0
  const colorOf = colorsIn(base, table, view)

  const spotOf = (place: Place): Spot | undefined => {
    const column = fields.findIndex(({ id }) => id === place.field),
      line = lines.findIndex((one) => one.kind === 'row' && one.row.id === place.row && one.group === place.group)
    return column < 0 || line < 0 ? undefined : { line, column }
  }
  const written = writing === undefined ? undefined : spotOf(writing.at),
    columns = columnsOf(widths, view.frozen ?? 1, seen.left, seen.width, written?.column)
  const rowsIn = (top: number, bottom: number) =>
    lines.slice(top, bottom + 1).flatMap((line) => (line.kind === 'row' ? [line.row] : []))
  const rowsOf = (box: Box | undefined): readonly Row[] => (box === undefined ? [] : rowsIn(box.top, box.bottom))
  const choose = (next: Chosen | undefined) => {
    setChosen(next)
    // Only extensions want to know, and every arrow key comes here.
    if (!hasExtensions) return
    const [at, from] = next === undefined ? [] : [spotOf(next.at), spotOf(next.from)],
      box = at === undefined || from === undefined ? undefined : boxOf(at, from)
    tell({ is: 'pick records', view: view.id, records: [...new Set(rowsOf(box).map(({ id }) => id))] })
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
  const pickedRows = rowsOf(range),
    [onlyRow] = pickedRows,
    pickedFields = range === undefined ? [] : fields.slice(range.left, range.right + 1),
    [onlyField] = pickedFields

  const filled = range === undefined || filling === undefined ? undefined : fillBox(range, filling)

  const show = ({ line, column }: Spot) => {
    const grid = box.current
    if (grid === null) return
    const top = tops[line] ?? 0,
      bottom = (tops[line + 1] ?? 0) + headHeight + sumsHeight,
      fixed = leftOf(widths, columns.still),
      left = leftOf(widths, column) - fixed
    if (top < grid.scrollTop) grid.scrollTop = top
    else if (bottom > grid.scrollTop + grid.clientHeight) grid.scrollTop = bottom - grid.clientHeight
    if (column < columns.still) return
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
  const matches = find === undefined ? [] : spotsOf(lines, fields, find.found)
  const findNext = (way: 1 | -1) => {
    const next = nextSpot(matches, at, way)
    if (next !== undefined) go(next)
  }
  useImperativeHandle(find?.step, () => findNext)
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
    if (field?.kind === 'person') void host.loadPeople()
    if (field === undefined || row === undefined || !mayWrite(table, field)) return
    if (field.kind === 'checkbox') set(place, cell(base, table, row, field) !== true)
    else write({ at: place, ...(text === undefined ? {} : { start: text }) })
  }
  /** A button in the chosen cell. Everybody who sees it can use it. */
  const press = ({ row: record, field: id }: Place): boolean => {
    const field = table.fields[id],
      row = table.records[record]
    if (field?.kind !== 'button' || row === undefined) return false
    const to = safeAddress(cell(base, table, row, field))
    if (to !== undefined) window.open(to, '_blank', 'noopener,noreferrer')
    return true
  }
  const set = (place: Place, value: Json) =>
    act(
      [{ edit: 'setValues', table: table.id, records: [{ id: place.row, values: { [place.field]: value } }] }],
      `Change ${table.fields[place.field]?.name ?? 'a value'}`,
    )
  /** What a new record needs to show in these groups of the view. */
  const startIn = (within: readonly Branch[]) => {
    const values = startValues(table, view, base, mayWrite)
    for (const { field, key } of within)
      if (key !== '' && mayWrite(table, field) && field.kind !== 'signature')
        values[field.id] = isList(field) ? [key] : field.kind === 'checkbox' ? key === 'true' : key
    return values
  }
  const add = (within: readonly Branch[]) => {
    const id = `r_${newId()}`,
      values = startIn(within)
    if (!act([{ edit: 'addRecords', table: table.id, records: [{ id, values }] }], 'Add a record')) return
    if (first === undefined) return
    const place = { row: id, field: first.id, group: within.at(-1)?.path }
    choose({ at: place, from: place })
    write({ at: place })
  }
  const clear = () => {
    const values = Object.fromEntries(
      pickedFields.filter((field) => mayWrite(table, field)).map(({ id }) => [id, null]),
    )
    if (Object.keys(values).length > 0 && pickedRows.length > 0)
      act(
        [{ edit: 'setValues', table: table.id, records: pickedRows.map(({ id }) => ({ id, values })) }],
        'Clear cells',
      )
  }

  /** Writes what the chosen cells continue to, and chooses all of it. */
  const fill = () => {
    fillTo(undefined)
    if (filled === undefined || range === undefined) return
    const { way } = filled,
      isBack = way === 'up' || way === 'left',
      inOrder = <Item,>(items: readonly Item[]) => (isBack ? items.toReversed() : items),
      isAcross = way === 'left' || way === 'right'
    const edits = fillEdits(
      base,
      table,
      {
        rows: isAcross ? pickedRows : inOrder(pickedRows),
        fields: isAcross ? inOrder(pickedFields) : pickedFields,
      },
      {
        rows: inOrder(rowsIn(filled.top, filled.bottom)),
        fields: inOrder(fields.slice(filled.left, filled.right + 1)),
      },
      isAcross,
      mayWrite,
    )
    if (edits.length === 0 || !act(edits, 'Fill cells')) return
    const begin = placeAt({
        line: step(lines, Math.min(range.top, filled.top) - 1, 1),
        column: Math.min(range.left, filled.left),
      }),
      end = placeAt({
        line: step(lines, Math.max(range.bottom, filled.bottom) + 1, -1),
        column: Math.max(range.right, filled.right),
      })
    if (begin !== undefined && end !== undefined) choose({ at: begin, from: end })
  }
  /** Copies the first of the chosen records into the others, or the record above into a single one. */
  const fillDown = () => {
    if (range === undefined) return
    const isOne = pickedRows.length === 1,
      above = isOne ? step(lines, range.top, -1) : range.top
    if (isOne && above === range.top) return
    const [source] = rowsIn(above, above),
      to = isOne ? pickedRows : pickedRows.slice(1)
    if (source === undefined) return
    const edits = fillEdits(
      base,
      table,
      { rows: [source], fields: pickedFields },
      { rows: to, fields: [] },
      false,
      mayWrite,
    )
    if (edits.length > 0) act(edits, 'Fill down')
  }
  const onFillMove = ({ clientX, clientY, pointerId, currentTarget: grid }: PointerEvent<HTMLElement>) => {
    if (filling === undefined || !grid.hasPointerCapture(pointerId)) return
    const { left, top } = grid.getBoundingClientRect(),
      x = clientX - left,
      fixed = leftOf(widths, columns.still),
      across = x < fixed ? x : x + grid.scrollLeft
    let column = 0
    while (column < fields.length - 1 && leftOf(widths, column + 1) <= across) column++
    const spot = { line: lineAtHeight(tops, clientY - top - headHeight + grid.scrollTop), column }
    fillTo(spot)
    show(spot)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return
    const isBig = event.metaKey || event.ctrlKey
    if (at === undefined || chosen === undefined) {
      if (event.key.startsWith('Arrow')) go({ line: step(lines, -1, 1), column: 0 })
      return
    }
    if (range !== undefined && mayEdit && event.altKey && !isBig && event.key.startsWith('Arrow')) {
      // The same as dragging the corner: arrows say how far, and Enter writes it.
      const { line, column } = filling ?? { line: range.bottom, column: range.right },
        isUp = event.key === 'ArrowUp',
        isLeft = event.key === 'ArrowLeft'
      const spot =
        isUp || event.key === 'ArrowDown'
          ? { line: step(lines, isUp && filling === undefined ? range.top : line, isUp ? -1 : 1), column }
          : {
              line,
              column: Math.max(
                0,
                Math.min(
                  fields.length - 1,
                  (isLeft && filling === undefined ? range.left : column) + (isLeft ? -1 : 1),
                ),
              ),
            }
      fillTo(spot)
      show(spot)
      event.preventDefault()
      return
    }
    if (filling !== undefined) {
      if (event.key === 'Alt') return
      event.preventDefault()
      if (event.key === 'Enter') fill()
      else fillTo(undefined)
      return
    }
    const page = Math.max(1, Math.floor(seen.height / high) - 2)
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
    } else if (isBig && event.key.toLowerCase() === 'd') {
      if (mayEdit) fillDown()
    } else if (isBig || event.altKey) return
    else if (event.key === 'Enter' && press(chosen.at)) event.preventDefault()
    else if (event.key === 'Enter' || event.key === 'F2') start(chosen.at)
    else if (event.key === ' ') open(chosen.at.row)
    else if (event.key === 'Backspace' || event.key === 'Delete') {
      if (mayEdit) clear()
    } else if (event.key === 'Escape') choose({ at: chosen.at, from: chosen.at })
    else if (event.key.length === 1 && !untyped.includes(table.fields[chosen.at.field]?.kind ?? 'checkbox'))
      start(chosen.at, event.key)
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
    const field = chosen === undefined ? undefined : table.fields[chosen.at.field],
      row = chosen === undefined ? undefined : table.records[chosen.at.row],
      files = [...event.clipboardData.files]
    if (field?.kind === 'files' && row !== undefined && files.length > 0 && mayWrite(table, field))
      return void addFiles({ host, act, table, row, field }, files)
    const below = lines.slice(range.top).flatMap((line) => (line.kind === 'row' ? [line.row] : []))
    const edits = pasteEdits(
      table,
      event.clipboardData.getData('text/plain'),
      below,
      fields.slice(range.left),
      { rows: pickedRows.length, fields: pickedFields.length },
      startValues(table, view, base, mayWrite),
      mayWrite,
    )
    if (edits.length > 0) act(edits, 'Paste')
  }

  const top = lineAtHeight(tops, seen.top - extra),
    bottom = Math.min(lines.length, lineAtHeight(tops, seen.top + seen.height + extra) + 1)
  const wide = leftOf(widths, widths.length) + (mayBuild ? 48 : 0),
    canFill = writing === undefined && pickedFields.some((field) => mayWrite(table, field))
  const isWhole = range !== undefined && range.left === 0 && range.right === fields.length - 1

  const cellOf = (line: Extract<Line, { kind: 'row' }>, lineAt: number, column: number) => {
    const field = fields[column]
    if (field === undefined) return null
    const place = { row: line.row.id, field: field.id, group: line.group },
      isAt = at?.line === lineAt && at.column === column,
      tint = colorOf(line.row, field.id)
    const isWriting =
      writing !== undefined &&
      writing.at.row === place.row &&
      writing.at.field === place.field &&
      writing.at.group === place.group
    return (
      // biome-ignore lint/a11y/useFocusableInteractive: focus stays on the grid, which names its active cell
      <div
        key={field.id}
        id={isAt ? `at-cell-${table.id}` : undefined}
        role="gridcell"
        aria-colindex={column + 2}
        aria-selected={range !== undefined && isIn(range, lineAt, column)}
        aria-readonly={!mayWrite(table, field)}
        className="at-cell"
        data-at={isAt}
        data-still={column < columns.still}
        data-fill={filled !== undefined && isIn(filled, lineAt, column)}
        data-found={find?.found.get(place.row)?.includes(place.field)}
        style={{ width: widths[column], ...(column < columns.still ? { left: leftOf(widths, column) } : {}) }}
        onPointerDown={(event) => {
          if (event.button !== 0 || isWriting || (event.target as Element).closest('a, button') !== null) return
          fillTo(undefined)
          if (event.shiftKey && chosen !== undefined) choose({ at: place, from: chosen.from })
          else choose({ at: place, from: place })
          if (field.kind === 'checkbox' && !event.shiftKey && isAt) start(place)
        }}
        onPointerEnter={(event) => {
          if (event.buttons !== 1 || filling !== undefined) return
          if (chosen !== undefined && writing === undefined && sizing === undefined)
            choose({ at: place, from: chosen.from })
        }}
        onDoubleClick={() => {
          if (field.kind !== 'checkbox') start(place)
        }}
      >
        {tint === undefined ? null : <i className="at-tint" data-color={tint} />}
        <GridCell
          host={host}
          act={act}
          base={base}
          table={table}
          row={line.row}
          field={field}
          mayEdit={mayWrite(table, field)}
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
        {canFill && lineAt === range?.bottom && column === range.right ? (
          <span
            className="at-fill"
            title={say('Drag to continue these cells. With the keyboard: Alt and arrows, then Enter')}
            aria-hidden="true"
            onPointerDown={(event) => {
              event.stopPropagation()
              if (event.button !== 0) return
              event.preventDefault()
              // This corner may scroll out of the page, and the grid stays.
              box.current?.focus({ preventScroll: true })
              box.current?.setPointerCapture(event.pointerId)
              fillTo({ line: lineAt, column })
            }}
            onDoubleClick={(event) => event.stopPropagation()}
          />
        ) : null}
      </div>
    )
  }

  const sumOf = (column: number) => {
    const field = fields[column]
    return field === undefined ? null : (
      // biome-ignore lint/a11y/useFocusableInteractive: focus stays on the grid, which names its active cell
      <div
        key={field.id}
        role="gridcell"
        aria-colindex={column + 2}
        className="at-cell"
        data-still={column < columns.still}
        style={{ width: widths[column], ...(column < columns.still ? { left: leftOf(widths, column) } : {}) }}
      >
        <ColumnSum act={act} base={base} table={table} view={view} rows={rows} field={field} mayArrange={mayArrange} />
      </div>
    )
  }

  return (
    <>
      {find === undefined || find.words === '' ? null : (
        <FindBar
          find={find}
          count={matches.length}
          at={matches.findIndex(({ line, column }) => line === at?.line && column === at.column)}
          step={findNext}
        />
      )}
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
        onPointerMove={onFillMove}
        onPointerUp={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) fill()
        }}
        onPointerCancel={() => fillTo(undefined)}
      >
        <div style={{ height: Math.max(headHeight + whole + sumsHeight + 40, seen.height), width: wide }}>
          <GridHead
            host={host}
            act={act}
            base={base}
            table={table}
            view={view}
            rows={rows}
            fields={fields}
            widths={widths}
            columns={columns}
            mayBuild={mayBuild}
            mayArrange={mayArrange}
            size={size}
            sized={(field, width) => {
              act(
                [changeView(table, view, { widths: { ...view.widths, [field]: width } })],
                'Change the width of a column',
              )
              size(undefined)
            }}
            shutAll={isGrouped ? shutAll : undefined}
          />
          {drawn(lines, top, bottom, written?.line).map(({ line, lineAt }) => {
            const style = { top: headHeight + (tops[lineAt] ?? 0), width: wide }
            if (line.kind === 'group')
              return (
                <GroupHeading
                  key={`group ${line.group.path}`}
                  base={base}
                  table={table}
                  view={view}
                  line={line}
                  rowAt={lineAt + 2}
                  toggle={() => toggle(line.group.path)}
                  fields={fields}
                  widths={widths}
                  columns={columns}
                  style={style}
                />
              )
            if (line.kind === 'add')
              return (
                <Fragment key={`add ${line.within.at(-1)?.path ?? ''}`}>
                  <button type="button" className="at-line at-add" style={style} onClick={() => add(line.within)}>
                    <span className="at-add-name" style={{ paddingInlineStart: 10 + line.within.length * 14 }}>
                      <Icon name="plus" />
                      {say('Add a record')}
                    </span>
                  </button>
                  <div className="at-line at-add-more" style={style}>
                    <AddFromTemplate
                      act={act}
                      base={base}
                      table={table}
                      view={view}
                      values={startIn(line.within)}
                      open={open}
                    />
                  </div>
                </Fragment>
              )
            const isPicked = isWhole && lineAt >= range.top && lineAt <= range.bottom,
              color = colorOf(line.row)
            return (
              // biome-ignore lint/a11y/useFocusableInteractive: focus stays on the grid, which names its active cell
              <div
                key={`${line.group ?? ''} ${line.row.id}`}
                className="at-line"
                role="row"
                aria-rowindex={lineAt + 2}
                data-picked={isPicked}
                data-high={textLines > 1}
                style={{ ...style, height: high, '--lines': textLines } as CSSProperties}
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
                {/** biome-ignore lint/a11y/useKeyWithClickEvents: the grid itself handles the keys */}
                {/** biome-ignore lint/a11y/useFocusableInteractive: focus stays on the grid, which names its active cell */}
                <div
                  role="rowheader"
                  className="at-edge"
                  style={{ width: edgeWidth }}
                  draggable={mayAdd && view.sorts.length === 0 && !isGrouped}
                  onDragStart={(event) => event.dataTransfer.setData('application/x-row', line.row.id)}
                  onClick={(event) => {
                    const end = placeAt({ line: lineAt, column: fields.length - 1 }),
                      begin = placeAt({ line: event.shiftKey && from !== undefined ? from.line : lineAt, column: 0 })
                    if (end !== undefined && begin !== undefined) choose({ at: end, from: begin })
                    box.current?.focus({ preventScroll: true })
                  }}
                >
                  {color === undefined ? null : <i className="at-mark" data-color={color} />}
                  <span className="at-number">{line.number}</span>
                  <button
                    type="button"
                    className="ao-press at-open"
                    title={say('Open (space)')}
                    aria-label={say('Open this record')}
                    tabIndex={-1}
                    onClick={(event) => {
                      event.stopPropagation()
                      open(line.row.id)
                    }}
                  >
                    <Icon name="expand" />
                  </button>
                </div>
                {Array.from({ length: columns.still }, (_, index) => cellOf(line, lineAt, index))}
                <span style={{ width: columns.before, flex: 'none' }} />
                {Array.from({ length: columns.to - columns.from }, (_, index) =>
                  cellOf(line, lineAt, columns.from + index),
                )}
              </div>
            )
          })}
          {!hasSums ? null : (
            // biome-ignore lint/a11y/useFocusableInteractive: focus stays on the grid, which names its active cell
            <div className="at-line at-sums" role="row" aria-rowindex={lines.length + 2}>
              <div className="at-edge" style={{ width: edgeWidth }} />
              {Array.from({ length: columns.still }, (_, index) => sumOf(index))}
              <span style={{ width: columns.before, flex: 'none' }} />
              {Array.from({ length: columns.to - columns.from }, (_, index) => sumOf(columns.from + index))}
            </div>
          )}
        </div>
      </div>
      <GridFoot
        base={base}
        table={table}
        count={rows.length}
        rows={pickedRows}
        fields={pickedFields}
        remove={
          mayAdd && isWhole && pickedRows.length > 0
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
        more={
          <>
            {pickedRows.length !== 1 ||
            pickedFields.length !== 1 ||
            onlyRow === undefined ||
            onlyField === undefined ? null : (
              <CellActions
                key={`${onlyRow.id} ${onlyField.id}`}
                base={base}
                table={table}
                row={onlyRow}
                field={onlyField}
                value={cell(base, table, onlyRow, onlyField)}
              />
            )}
            {isWhole && pickedRows.length > 0 && host.visits === undefined ? (
              <RowActions act={act} base={base} table={table} rows={pickedRows} mayEdit={mayEdit} />
            ) : null}
          </>
        }
      />
    </>
  )
}
export const widthOf = (view: View, field: Field): number =>
  view.widths[field.id] ?? (field.kind === 'checkbox' || field.kind === 'rating' || field.kind === 'number' ? 120 : 180)
