import {
  cell,
  colorsIn,
  fieldsIn,
  fieldsOf,
  type Json,
  mostLevels,
  nameOf,
  type Outlined,
  outlineOf,
  type Table,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { useMayWrite } from '../../cells/base-now.ts'
import { CellShow } from '../../cells/show.tsx'
import { IconPress, Press } from '../../controls/press.tsx'
import { newId } from '../../host.ts'
import { say, sayCount } from '../../words/say.ts'
import { startValues } from '../fields.ts'
import type { ViewProps } from './grid.tsx'

const atOnce = 300,
  fromOtherTables = 4
interface Line {
  readonly branch: Outlined
  /** The records above it and itself. The same record can stand under several. */
  readonly path: string
  readonly above: Outlined | undefined
}
function linesOf(branches: readonly Outlined[], shut: ReadonlySet<string>, over?: Line): readonly Line[] {
  return branches.flatMap((branch): readonly Line[] => {
    const line = { branch, path: `${over?.path ?? ''}/${branch.row.id}`, above: over?.branch }
    return [line, ...(shut.has(line.path) ? [] : linesOf(branch.under, shut, line))]
  })
}
const pathsOf = (branches: readonly Outlined[], above = ''): readonly string[] =>
  branches.flatMap(({ row, under }) =>
    under.length === 0 ? [] : [`${above}/${row.id}`, ...pathsOf(under, `${above}/${row.id}`)],
  )

/** Records under each other: those of one table under their parent, or linked records under each record. */
export function List({ act, base, table, view, rows, mayEdit, open, paper }: ViewProps): ReactNode {
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set()),
    [count, setCount] = useState(paper === undefined ? atOnce : Number.POSITIVE_INFINITY),
    mayWrite = useMayWrite()
  const parent = table.fields[view.parent ?? ''],
    outline = outlineOf(base, table, view, rows),
    lines = linesOf(outline, shut),
    folds = pathsOf(outline),
    colorOf = colorsIn(base, table, view)
  const add = (to: Table, values: Readonly<Record<string, Json>>, says: string, path?: string) => {
    const id = `r_${newId()}`
    if (!act([{ edit: 'addRecords', table: to.id, records: [{ id, values }] }], says)) return
    if (path !== undefined) setShut(new Set([...shut].filter((one) => one !== path)))
    open(id, to.id)
  }
  /** How to add a record under this one, if there can be one. */
  const childOf = ({ table: from, row, level }: Outlined) => {
    if (!mayEdit) return undefined
    if (parent?.kind === 'link')
      return level === mostLevels || table.source !== undefined || !mayWrite(table, parent)
        ? undefined
        : { to: table, values: { [parent.id]: [row.id] } }
    const link = from.fields[view.below?.[level - 1] ?? ''],
      to = link?.kind === 'link' ? base.tables[link.table] : undefined
    return link?.kind !== 'link' || to === undefined || to.source !== undefined || !mayWrite(from, link)
      ? undefined
      : { to, values: { [link.mirror]: [row.id] } }
  }
  const shownIn = (from: Table, level: number) => {
    const [, ...rest] = from === table ? fieldsIn(table, view) : fieldsOf(from)
    return from === table && level === 1
      ? rest.filter(({ id }) => !view.hidden.includes(id) && id !== view.parent && id !== view.below?.[0])
      : from === table
        ? rest.filter(({ id }) => !view.hidden.includes(id) && id !== view.parent)
        : rest.filter(({ kind }) => kind !== 'link').slice(0, fromOtherTables)
  }
  return (
    <div className="at-scroll at-outline" data-screen>
      {folds.length === 0 ? null : (
        <div className="ao-row at-calendar-head">
          <span className="ao-quiet">{sayCount(rows.length, '{count} record', '{count} records')}</span>
          <Press says={say('Open all')} off={shut.size === 0} onPress={() => setShut(new Set())} />
          <Press says={say('Shut all')} onPress={() => setShut(new Set(folds))} />
        </div>
      )}
      <ul>
        {lines.slice(0, count).map(({ branch, path, above }) => {
          const { table: from, row, level, under, deeper } = branch,
            name = nameOf(base, from, row.id),
            isShut = shut.has(path),
            child = childOf(branch),
            color = from === table ? colorOf(row) : undefined
          return (
            <li key={path} className="at-outline-line" style={{ paddingInlineStart: 8 + (level - 1) * 26 }}>
              {color === undefined ? null : <i className="at-mark" data-color={color} />}
              {under.length === 0 ? (
                <span className="at-outline-gap" />
              ) : (
                <button
                  type="button"
                  className="ao-press at-outline-fold"
                  aria-expanded={!isShut}
                  aria-label={say('{count} under {name}', { count: under.length, name })}
                  onClick={() => {
                    const next = new Set(shut)
                    if (!next.delete(path)) next.add(path)
                    setShut(next)
                  }}
                >
                  {isShut ? '▸' : '▾'}
                </button>
              )}
              <button
                type="button"
                className="ao-press at-outline-name"
                aria-description={
                  above === undefined
                    ? undefined
                    : say('Under {name}', { name: nameOf(base, above.table, above.row.id) })
                }
                onClick={() => open(row.id, from.id)}
              >
                <span className="at-cut">{name}</span>
              </button>
              {under.length === 0 && deeper === 0 ? null : (
                <span className="ao-quiet">
                  {deeper === 0 ? under.length : say('{count} below', { count: deeper })}
                </span>
              )}
              <span className="at-outline-fields">
                {shownIn(from, level).map((field) => {
                  const value = cell(base, from, row, field)
                  return value === undefined ? null : (
                    <span key={field.id} className="at-outline-field" title={field.name}>
                      <span className="ao-quiet">{field.name}</span>
                      <CellShow base={base} table={from} field={field} value={value} />
                    </span>
                  )
                })}
              </span>
              {child === undefined ? null : (
                <IconPress
                  icon="plus"
                  says={say('Add under {name}', { name })}
                  onPress={() => add(child.to, child.values, 'Add under a record', path)}
                />
              )}
            </li>
          )
        })}
      </ul>
      <div className="at-after">
        {lines.length <= count ? null : (
          <Press
            look="plain"
            says={say('Show more ({count})', { count: lines.length - count })}
            onPress={() => setCount(count + atOnce)}
          />
        )}
        {!mayEdit || table.source !== undefined ? null : (
          <Press
            icon="plus"
            says={say('Add a record')}
            onPress={() => add(table, startValues(table, view, base, mayWrite), say('Add a record'))}
          />
        )}
      </div>
    </div>
  )
}
