import type { Base, Branch, Field, Table, View } from '@agent-tables/engine'
import type { CSSProperties, ReactNode } from 'react'
import { Chip } from '../../cells/show.tsx'
import { Icon } from '../../controls/icon.tsx'
import { language, say } from '../../words/say.ts'
import { GroupSum } from './grid-sums.tsx'
import { type Columns, edgeWidth, type Line, leftOf } from './lines.ts'

/** What a group is about, and how many records it has. */
export function GroupName({ group: { field, name, key, rows } }: { readonly group: Branch }): ReactNode {
  const option =
    field.kind === 'choice' || field.kind === 'choices' ? field.options.find(({ id }) => id === key) : undefined
  return (
    <>
      <span className="ao-quiet">{field.name}</span>{' '}
      {option === undefined ? <span className="at-cut">{name || say('Blank')}</span> : <Chip option={option} />}{' '}
      <span className="ao-quiet">{rows.length.toLocaleString(language())}</span>
    </>
  )
}
/** The heading of a group, with what its columns come to. */
export function GroupHeading({
  base,
  table,
  view,
  line: { group, level, isOpen },
  rowAt,
  toggle,
  fields,
  widths,
  columns: { still, from, to, before },
  style,
}: {
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly line: Extract<Line, { readonly kind: 'group' }>
  readonly rowAt: number
  readonly toggle: () => void
  readonly fields: readonly Field[]
  readonly widths: readonly number[]
  readonly columns: Columns
  readonly style: CSSProperties
}): ReactNode {
  const { rows } = group,
    [first] = fields
  const sum = (at: number) => {
    const field = fields[at]
    return field === undefined ? null : (
      // biome-ignore lint/a11y/useFocusableInteractive: focus stays on the grid, which names its active cell
      <div
        key={field.id}
        role="gridcell"
        aria-colindex={at + 2}
        className="at-cell"
        data-still={at < still}
        style={{ width: widths[at], ...(at < still ? { left: leftOf(widths, at) } : {}) }}
      >
        <GroupSum base={base} table={table} view={view} rows={rows} field={field} />
      </div>
    )
  }
  // The name covers the first column, also when that scrolls away.
  const start = Math.max(1, from),
    skipped = still > 0 ? before : from === 0 ? 0 : before - (widths[0] ?? 0)
  return (
    // biome-ignore lint/a11y/useFocusableInteractive: focus stays on the grid, which names its active cell
    <div className="at-line at-group" role="row" aria-level={level + 1} aria-rowindex={rowAt} style={style}>
      {/** biome-ignore lint/a11y/useFocusableInteractive: focus stays on the grid, which names its active cell */}
      <div role="gridcell" className="at-group-name" style={{ width: edgeWidth + (widths[0] ?? 0) }}>
        <button
          type="button"
          className="at-group-toggle"
          aria-expanded={isOpen}
          style={{ paddingInlineStart: 10 + level * 14 }}
          onClick={toggle}
        >
          <Icon name={isOpen ? 'down' : 'right'} />
          <GroupName group={group} />
        </button>
        {first === undefined ? null : <GroupSum base={base} table={table} view={view} rows={rows} field={first} />}
      </div>
      {Array.from({ length: Math.max(0, still - 1) }, (_, index) => sum(index + 1))}
      <span style={{ width: skipped, flex: 'none' }} />
      {Array.from({ length: Math.max(0, to - start) }, (_, index) => sum(start + index))}
    </div>
  )
}
