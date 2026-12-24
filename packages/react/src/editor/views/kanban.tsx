import { canBeLane, canType, isNumeric, measured, measuredText, nameField, type RawEdit } from '@agent-tables/engine'
import { type DragEvent, type KeyboardEvent, type ReactNode, useState } from 'react'
import { useMayBuild, useMayWrite } from '../../cells/base-now.ts'
import { MenuItem, PopupPress } from '../../controls/popup.tsx'
import { IconPress, Press } from '../../controls/press.tsx'
import { newId } from '../../host.ts'
import { say } from '../../words/say.ts'
import { NameDialog } from '../dialogs/name-dialog.tsx'
import { startValues } from '../fields.ts'
import { allowDrop, Card, dropped, startDrag } from './card.tsx'
import { focusSoon } from './focus-soon.ts'
import type { ViewProps } from './grid.tsx'
import { addLane, type Lane, lanesOf, moveCard, moveLane, renameLane, startInLane } from './lanes.ts'

const atOnce = 50
/** Where a card that is being dragged would go. */
interface Over {
  readonly lane: string
  readonly card?: string
  readonly side?: 'before' | 'after'
}
export function Kanban({ act, base, table, view, rows, mayEdit, open }: ViewProps): ReactNode {
  const [more, setMore] = useState<Readonly<Record<string, number>>>({}),
    [shut, setShut] = useState<readonly string[]>([]),
    [over, setOver] = useState<Over>(),
    [naming, setNaming] = useState<Lane | 'new'>(),
    mayWrite = useMayWrite(),
    mayBuild = useMayBuild()
  const by = table.fields[view.group ?? '']
  // Shown to somebody without an account, people and links are options, and there can be several.
  if (by === undefined || !(canBeLane(by) || (!mayEdit && by.kind === 'choices')))
    return (
      <p className="ao-empty">
        {say('A kanban needs a field with one choice, people or a link for its lanes. Add one, and pick it above.')}
      </p>
    )
  const lanes = lanesOf(base, table, rows, by),
    total = table.fields[view.total ?? ''],
    // With an order of its own, the view decides where a card goes in its lane, and so does a source.
    isFree = view.sorts.length === 0 && table.source === undefined,
    // Moving a card writes in this field.
    mayMove = mayEdit && mayWrite(table, by)
  const put = (record: string, from: string, lane: string, before: string | null | undefined): boolean => {
    const edits = moveCard(base, table, by, { record, lane: from }, lane, isFree ? before : undefined)
    return edits.length > 0 && act(edits, 'Move a card')
  }
  /** Reads from the page which card the pointer is over, and which half of it. */
  const overIn = (event: DragEvent<HTMLElement>, lane: string): Over => {
    const card = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-card]') : null,
      id = card?.getAttribute('data-card') ?? undefined
    if (!isFree || card === null || id === undefined) return { lane }
    const { top, height } = card.getBoundingClientRect()
    return { lane, card: id, side: event.clientY < top + height / 2 ? 'before' : 'after' }
  }
  const drop = (event: DragEvent<HTMLElement>, lane: Lane) => {
    setOver(undefined)
    const moved = dropped(event, 'lane')
    if (moved !== undefined) {
      shift(moved, lane.key)
      return
    }
    const [record = '', from = ''] = dropped(event, 'record')?.split(' ') ?? []
    if (record === '') return
    const { card, side } = overIn(event, lane.key),
      at = lane.rows.findIndex(({ id }) => id === card)
    put(record, from, lane.key, at < 0 ? null : (lane.rows[side === 'before' ? at : at + 1]?.id ?? null))
  }
  /** A lane goes where the other one is, and the ones between make room. */
  const shift = (lane: string, to: string) => {
    const keys = lanes.map(({ key }) => key).filter((key) => key !== ''),
      from = keys.indexOf(lane),
      at = to === '' ? keys.length - 1 : keys.indexOf(to)
    if (from < 0 || at < 0 || from === at) return
    const edit = moveLane(table, by, lane, keys[from < at ? at + 1 : at] ?? null)
    if (edit !== undefined) act([edit], 'Move a lane')
  }
  const press = (event: KeyboardEvent<HTMLElement>, record: string, lane: Lane, at: number) => {
    if (!event.altKey || event.shiftKey || event.metaKey || event.ctrlKey || !event.key.startsWith('Arrow')) return
    event.preventDefault()
    const box = event.currentTarget.closest<HTMLElement>('[data-screen]')
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const before = event.key === 'ArrowUp' ? lane.rows[at - 1]?.id : (lane.rows[at + 2]?.id ?? null)
      if (before === undefined || (event.key === 'ArrowDown' && at === lane.rows.length - 1)) return
      if (put(record, lane.key, lane.key, before)) focusSoon(box, record)
      return
    }
    const way = event.key === 'ArrowLeft' ? -1 : 1,
      open = lanes.filter(({ key }) => !shut.includes(key)),
      next = open[open.findIndex(({ key }) => key === lane.key) + way]
    if (next === undefined) return
    const beside = next.rows[at]?.id
    if (put(record, lane.key, next.key, beside ?? null)) focusSoon(box, record)
  }
  const target = by.kind === 'link' ? base.tables[by.table] : undefined,
    named = target === undefined ? undefined : nameField(target),
    // Options belong to how the base is built, and linked records are records like others.
    mayShape = mayEdit && (target === undefined ? mayBuild : named !== undefined && mayWrite(target, named)),
    mayName = canType(by) && addLane(base, table, by, 'x') !== undefined,
    // People come in the order of their names.
    mayShift = by.kind !== 'person' && canType(by)
  return (
    <div className="at-lanes" data-screen>
      {lanes.map((lane, index) => {
        const { key, color, rows: cards } = lane,
          name = key === '' ? say('No {name}', { name: by.name }) : lane.name,
          count = more[key] ?? atOnce,
          sum =
            total === undefined || !isNumeric(total)
              ? undefined
              : measuredText(
                  table,
                  { how: 'sum', field: total.id },
                  measured(base, table, cards, { how: 'sum', field: total.id }),
                )
        const isShut = shut.includes(key),
          title = (
            <>
              {key === '' ? (
                <span className="ao-quiet at-cut">{name}</span>
              ) : (
                <span className="at-chip" data-color={color ?? 'gray'}>
                  {name}
                </span>
              )}
              <span className="ao-quiet">{cards.length}</span>
            </>
          )
        return (
          <section
            key={key}
            className="at-lane"
            aria-label={name}
            data-shut={isShut || undefined}
            data-over={(over?.lane === key && over.card === undefined) || undefined}
            onDragOver={(event) => {
              if (!mayMove) return
              allowDrop(event, 'lane')
              if (!allowDrop(event, 'record')) return
              const next = overIn(event, key)
              if (next.lane !== over?.lane || next.card !== over.card || next.side !== over.side) setOver(next)
            }}
            onDragLeave={(event) => {
              const to = event.relatedTarget
              if (!(to instanceof Node && event.currentTarget.contains(to))) setOver(undefined)
            }}
            onDragEnd={() => setOver(undefined)}
            onDrop={(event) => drop(event, lane)}
          >
            <header
              draggable={mayShape && mayShift && key !== ''}
              onDragStart={(event) => startDrag(event, 'lane', key)}
            >
              {isShut ? (
                <button
                  type="button"
                  className="ao-press at-lane-open"
                  aria-label={say('Open {name}', { name })}
                  onClick={() => setShut(shut.filter((one) => one !== key))}
                >
                  {title}
                </button>
              ) : (
                <>
                  {title}
                  {sum === undefined ? null : (
                    <span className="at-lane-total" title={say('Total of {name}', { name: total?.name ?? '' })}>
                      {sum}
                    </span>
                  )}
                  <span className="ao-spread" />
                  <PopupPress icon="more" says={say('Menu of the lane {name}', { name })} shown={false}>
                    {(close) => {
                      const item = (does: () => void) => () => {
                        close()
                        does()
                      }
                      const isFirst = index === 0,
                        isLast = lanes[index + 1] === undefined || lanes[index + 1]?.key === ''
                      return (
                        <div className="at-menu">
                          <MenuItem icon="minus" says={say('Collapse')} onPress={item(() => setShut([...shut, key]))} />
                          {!mayShape || key === '' ? null : (
                            <>
                              <MenuItem
                                icon="settings"
                                says={say('Rename')}
                                off={!mayName}
                                onPress={item(() => setNaming(lane))}
                              />
                              <MenuItem
                                icon="left"
                                says={say('Move left')}
                                off={isFirst || !mayShift}
                                onPress={item(() => shift(key, lanes[index - 1]?.key ?? key))}
                              />
                              <MenuItem
                                icon="right"
                                says={say('Move right')}
                                off={isLast || !mayShift}
                                onPress={item(() => shift(key, lanes[index + 1]?.key ?? key))}
                              />
                            </>
                          )}
                        </div>
                      )
                    }}
                  </PopupPress>
                </>
              )}
            </header>
            {isShut ? null : (
              <div className="at-lane-cards">
                {cards.slice(0, count).map((row, at) => (
                  <Card
                    key={row.id}
                    base={base}
                    table={table}
                    view={view}
                    row={row}
                    lane={key}
                    mayDrag={mayMove}
                    open={open}
                    drop={over?.lane === key && over.card === row.id ? over.side : undefined}
                    {...(mayMove ? { onKeyDown: (event) => press(event, row.id, lane, at) } : {})}
                  />
                ))}
                {cards.length <= count ? null : (
                  <Press
                    says={say('Show more ({count})', { count: cards.length - count })}
                    onPress={() => setMore({ ...more, [key]: count + atOnce })}
                  />
                )}
                {!mayEdit || table.source !== undefined || (key !== '' && !mayMove) ? null : (
                  <Press
                    icon="plus"
                    says={say('Add')}
                    onPress={() => {
                      const id = `r_${newId()}`,
                        values = { ...startValues(table, view, base, mayWrite), ...startInLane(by, key) }
                      if (act([{ edit: 'addRecords', table: table.id, records: [{ id, values }] }], 'Add a card'))
                        open(id)
                    }}
                  />
                )}
              </div>
            )}
          </section>
        )
      })}
      {!mayShape || !mayName ? null : (
        <IconPress icon="plus" says={say('Add a lane')} onPress={() => setNaming('new')} />
      )}
      {naming === undefined ? null : (
        <NameDialog
          title={naming === 'new' ? say('Add a lane') : say('Rename {name}', { name: naming.name })}
          name={naming === 'new' ? '' : naming.name}
          doneSays={naming === 'new' ? say('Add') : say('Save')}
          close={() => setNaming(undefined)}
          save={(name) => {
            const edit: RawEdit | undefined =
              naming === 'new' ? addLane(base, table, by, name) : renameLane(base, table, by, naming.key, name)
            return edit !== undefined && act([edit], naming === 'new' ? `Add the lane ${name}` : 'Rename a lane')
          }}
        />
      )}
    </div>
  )
}
