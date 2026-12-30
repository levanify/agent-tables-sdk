import {
  aiOf,
  type Base,
  type Field,
  fieldsIn,
  isWorkedOut,
  nameField,
  type Row,
  type Table,
  type View,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { useMayWrite } from '../../cells/base-now.ts'
import type { Act } from '../../cells/input.tsx'
import { Icon } from '../../controls/icon.tsx'
import { MenuItem, PopupPress } from '../../controls/popup.tsx'
import { IconPress } from '../../controls/press.tsx'
import type { BaseHost } from '../../host.ts'
import { say } from '../../words/say.ts'
import { FieldLock } from '../dialogs/access.tsx'
import { AiRun } from '../dialogs/ai-run.tsx'
import { FieldDialog } from '../dialogs/field-dialog.tsx'
import { changeView, orderWith } from '../fields.ts'
import { kindIcons } from './kind-icons.ts'
import { type Columns, edgeWidth, leftOf } from './lines.ts'

export function GridHead({
  host,
  act,
  base,
  table,
  view,
  rows,
  fields,
  widths,
  columns,
  mayBuild,
  mayArrange,
  size,
  sized,
  shutAll,
}: {
  readonly host: BaseHost
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly rows: readonly Row[]
  readonly fields: readonly Field[]
  readonly widths: readonly number[]
  readonly columns: Columns
  /** Whether the fields themselves can be changed. */
  readonly mayBuild: boolean
  /** Whether the view itself can be changed. */
  readonly mayArrange: boolean
  readonly size: (at: { readonly field: string; readonly width: number }) => void
  readonly sized: (field: string, width: number) => void
  /** Closes or opens every group, if there are groups. */
  readonly shutAll: ((isShut: boolean) => void) | undefined
}): ReactNode {
  const [dialog, setDialog] = useState<{ readonly field?: Field; readonly runs?: Field }>(),
    mayWrite = useMayWrite()
  const isFirst = (field: Field) => nameField(table) === field
  const all = fieldsIn(table, view),
    { still } = columns,
    frozen = view.frozen ?? 1
  const place = (id: string, before: string | null) =>
    act([changeView(table, view, { fieldOrder: orderWith(table, view, id, before) })], 'Move a column')
  const heading = (at: number) => {
    const field = fields[at],
      width = widths[at] ?? 180
    if (field === undefined) return null
    const next = all[all.indexOf(field) + 1],
      mayRun = aiOf(field) !== undefined && host.ai !== undefined && mayWrite(table, field)
    return (
      // biome-ignore lint/a11y/useFocusableInteractive: focus stays on the grid, which names its active cell
      <div
        key={field.id}
        role="columnheader"
        aria-colindex={at + 2}
        aria-description={field.description}
        className="at-cell at-head-cell"
        data-still={at < still}
        style={{ width, ...(at < still ? { left: leftOf(widths, at) } : {}) }}
        draggable={mayArrange && at > 0}
        onDragStart={(event) => event.dataTransfer.setData('application/x-field', field.id)}
        onDragOver={(event) => {
          if (mayArrange && event.dataTransfer.types.includes('application/x-field')) event.preventDefault()
        }}
        onDrop={(event) => {
          const id = event.dataTransfer.getData('application/x-field')
          if (id === '' || id === field.id) return
          event.preventDefault()
          // Dropped on the right half, it goes after this one.
          const { left, width } = event.currentTarget.getBoundingClientRect(),
            before = at === 0 || event.clientX > left + width / 2 ? (next?.id ?? null) : field.id
          if (before !== id) place(id, before)
        }}
      >
        <Icon name={kindIcons[field.kind]} />
        <span
          className="at-cut"
          title={field.description === undefined ? field.name : `${field.name}\n${field.description}`}
          data-described={field.description !== undefined}
        >
          {field.name}
        </span>
        <FieldLock table={table} field={field} />
        {!mayBuild && !mayArrange && !mayRun ? null : (
          <PopupPress icon="down" says={say('Menu of {name}', { name: field.name })} shown={false}>
            {(close) => {
              const run = (work: () => void) => () => {
                close()
                work()
              }
              const sort = (down: boolean) =>
                run(() =>
                  act([changeView(table, view, { sorts: [{ field: field.id, down }] })], `Sort by ${field.name}`),
                )
              return (
                <div className="at-menu">
                  {!mayRun ? null : (
                    <MenuItem
                      icon="robot"
                      says={say('Write with AI')}
                      onPress={run(() => setDialog({ runs: field }))}
                    />
                  )}
                  {!mayBuild ? null : (
                    <>
                      {field.synced === true ? (
                        <span className="ao-quiet">{say('Comes from {name}', { name: table.source?.name ?? '' })}</span>
                      ) : (
                        <MenuItem
                          icon="settings"
                          says={say('Change field')}
                          onPress={run(() => setDialog({ field }))}
                        />
                      )}
                      <MenuItem
                        icon="duplicate"
                        says={say('Duplicate field')}
                        onPress={run(() =>
                          act(
                            [{ edit: 'duplicateField', table: table.id, field: field.id }],
                            `Duplicate the field ${field.name}`,
                          ),
                        )}
                      />
                    </>
                  )}
                  {!mayBuild || isWorkedOut(field) ? null : (
                    <MenuItem
                      icon="duplicate"
                      says={say('Duplicate without values')}
                      onPress={run(() =>
                        act(
                          [{ edit: 'duplicateField', table: table.id, field: field.id, values: false }],
                          `Duplicate the field ${field.name}`,
                        ),
                      )}
                    />
                  )}
                  {!mayArrange ? null : (
                    <>
                      <MenuItem icon="up" says={say('Sort up')} onPress={sort(false)} />
                      <MenuItem icon="down" says={say('Sort down')} onPress={sort(true)} />
                      <MenuItem
                        icon="group"
                        says={say('Group by this')}
                        onPress={run(() =>
                          act(
                            [changeView(table, view, { groups: [{ field: field.id, down: false }] })],
                            `Group by ${field.name}`,
                          ),
                        )}
                      />
                      <MenuItem
                        icon="freeze"
                        says={at + 1 === frozen ? say('Let all columns scroll') : say('Freeze up to here')}
                        onPress={run(() =>
                          act([changeView(table, view, { frozen: at + 1 === frozen ? 0 : at + 1 })], 'Freeze columns'),
                        )}
                      />
                    </>
                  )}
                  {!mayArrange || isFirst(field) ? null : (
                    <>
                      <MenuItem
                        icon="left"
                        says={say('Move left')}
                        off={at < 2}
                        onPress={run(() => place(field.id, fields[at - 1]?.id ?? null))}
                      />
                      <MenuItem
                        icon="right"
                        says={say('Move right')}
                        off={at + 1 >= fields.length}
                        onPress={run(() =>
                          place(field.id, all[all.findIndex((one) => one === fields[at + 1]) + 1]?.id ?? null),
                        )}
                      />
                      <MenuItem
                        icon="minus"
                        says={say('Hide in this view')}
                        onPress={run(() =>
                          act([changeView(table, view, { hidden: [...view.hidden, field.id] })], `Hide ${field.name}`),
                        )}
                      />
                    </>
                  )}
                  {!mayBuild || isFirst(field) || field.synced === true ? null : (
                    <MenuItem
                      icon="bin"
                      says={say('Delete field')}
                      onPress={run(() =>
                        act([{ edit: 'deleteField', table: table.id, field: field.id }], `Delete ${field.name}`),
                      )}
                    />
                  )}
                </div>
              )
            }}
          </PopupPress>
        )}
        {!mayArrange ? null : (
          <span
            className="at-sizer"
            // The heading itself can be dragged, and that must not start here.
            draggable
            onDragStart={(event) => {
              event.preventDefault()
              event.stopPropagation()
            }}
            onPointerDown={(event) => {
              event.preventDefault()
              event.currentTarget.setPointerCapture(event.pointerId)
              size({ field: field.id, width })
            }}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId))
                size({ field: field.id, width: widthAt(event.currentTarget, event.clientX) })
            }}
            onPointerUp={(event) => sized(field.id, widthAt(event.currentTarget, event.clientX))}
          />
        )}
      </div>
    )
  }
  return (
    // biome-ignore lint/a11y/useFocusableInteractive: focus stays on the grid, which names its active cell
    <div className="at-line at-head" role="row" aria-rowindex={1}>
      <div className="at-edge" style={{ width: edgeWidth }}>
        {shutAll === undefined ? null : (
          <>
            <IconPress icon="collapse" says={say('Collapse all groups')} onPress={() => shutAll(true)} />
            <IconPress icon="unfold" says={say('Expand all groups')} onPress={() => shutAll(false)} />
          </>
        )}
      </div>
      {Array.from({ length: still }, (_, index) => heading(index))}
      <span style={{ width: columns.before, flex: 'none' }} />
      {Array.from({ length: columns.to - columns.from }, (_, index) => heading(columns.from + index))}
      {!mayBuild ? null : (
        <button
          type="button"
          className="ao-press at-add-field"
          title={say('Add a field')}
          aria-label={say('Add a field')}
          onClick={() => setDialog({})}
        >
          <Icon name="plus" />
        </button>
      )}
      {dialog === undefined ? null : dialog.runs !== undefined && host.ai !== undefined ? (
        <AiRun ai={host.ai} table={table} rows={rows} field={dialog.runs} close={() => setDialog(undefined)} />
      ) : (
        <FieldDialog
          host={host}
          act={act}
          base={base}
          table={table}
          {...(dialog.field === undefined ? {} : { field: dialog.field })}
          close={() => setDialog(undefined)}
        />
      )}
    </div>
  )
}
function widthAt(sizer: Element, x: number): number {
  const left = sizer.parentElement?.getBoundingClientRect().left ?? 0
  return Math.round(Math.max(60, Math.min(1_000, x - left)))
}
