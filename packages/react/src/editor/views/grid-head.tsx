// biome-ignore-all lint/a11y/useFocusableInteractive: focus stays on the grid, which names its active cell.
import { type Base, type Field, fieldsOf, nameField, type Table, type View } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import type { Act } from '../../cells/input.tsx'
import { Icon } from '../../controls/icon.tsx'
import { MenuItem, PopupPress } from '../../controls/popup.tsx'
import { FieldDialog } from '../dialogs/field-dialog.tsx'
import { changeView } from '../fields.ts'
import { kindIcons } from './kind-icons.ts'

export function GridHead({
  act,
  base,
  table,
  view,
  fields,
  widths,
  columns,
  mayEdit,
  size,
  sized,
}: {
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly fields: readonly Field[]
  readonly widths: readonly number[]
  readonly columns: { readonly from: number; readonly to: number; readonly before: number }
  readonly mayEdit: boolean
  readonly size: (at: { readonly field: string; readonly width: number }) => void
  readonly sized: (field: string, width: number) => void
}): ReactNode {
  const [dialog, setDialog] = useState<{ readonly field?: Field }>()
  const isFirst = (field: Field) => nameField(table) === field
  const all = fieldsOf(table)
  const heading = (at: number) => {
    const field = fields[at],
      width = widths[at] ?? 180
    if (field === undefined) return null
    const next = all[all.indexOf(field) + 1]
    return (
      <div
        key={field.id}
        role="columnheader"
        aria-colindex={at + 2}
        className="at-cell at-head-cell"
        data-first={at === 0}
        style={{ width, ...(at === 0 ? { left: 64 } : {}) }}
        draggable={mayEdit && at > 0}
        onDragStart={(event) => event.dataTransfer.setData('application/x-field', field.id)}
        onDragOver={(event) => {
          if (at > 0 && event.dataTransfer.types.includes('application/x-field')) event.preventDefault()
        }}
        onDrop={(event) => {
          const id = event.dataTransfer.getData('application/x-field')
          if (id === '' || id === field.id) return
          event.preventDefault()
          // Dropped on the right half, it goes after this one.
          const { left, width } = event.currentTarget.getBoundingClientRect(),
            before = event.clientX > left + width / 2 ? (next?.id ?? null) : field.id
          if (before !== id) act([{ edit: 'changeField', table: table.id, field: id, before }], 'Move a field')
        }}
      >
        <Icon name={kindIcons[field.kind]} />
        <span className="at-cut" title={field.name}>
          {field.name}
        </span>
        {!mayEdit ? null : (
          <PopupPress icon="down" says={`Menu of ${field.name}`} shown={false}>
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
                  <MenuItem icon="settings" says="Change field" onPress={run(() => setDialog({ field }))} />
                  <MenuItem icon="up" says="Sort up" onPress={sort(false)} />
                  <MenuItem icon="down" says="Sort down" onPress={sort(true)} />
                  <MenuItem
                    icon="group"
                    says="Group by this"
                    onPress={run(() => act([changeView(table, view, { group: field.id })], `Group by ${field.name}`))}
                  />
                  {isFirst(field) ? null : (
                    <>
                      <MenuItem
                        icon="minus"
                        says="Hide in this view"
                        onPress={run(() =>
                          act([changeView(table, view, { hidden: [...view.hidden, field.id] })], `Hide ${field.name}`),
                        )}
                      />
                      <MenuItem
                        icon="bin"
                        says="Delete field"
                        onPress={run(() =>
                          act([{ edit: 'deleteField', table: table.id, field: field.id }], `Delete ${field.name}`),
                        )}
                      />
                    </>
                  )}
                </div>
              )
            }}
          </PopupPress>
        )}
        {!mayEdit ? null : (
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
    <div className="at-line at-head" role="row" aria-rowindex={1}>
      <div className="at-edge" style={{ width: 64 }} />
      {heading(0)}
      <span style={{ width: columns.before, flex: 'none' }} />
      {Array.from({ length: columns.to - columns.from }, (_, index) => heading(columns.from + index))}
      {!mayEdit ? null : (
        <button
          type="button"
          className="ao-press at-add-field"
          title="Add a field"
          aria-label="Add a field"
          onClick={() => setDialog({})}
        >
          <Icon name="plus" />
        </button>
      )}
      {dialog === undefined ? null : (
        <FieldDialog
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
