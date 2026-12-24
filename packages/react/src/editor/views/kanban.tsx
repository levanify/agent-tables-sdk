import { groups, type RawEdit } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { Press } from '../../controls/press.tsx'
import { newId } from '../../host.ts'
import { startValues } from '../fields.ts'
import { allowDrop, Card, dropped } from './card.tsx'
import type { ViewProps } from './grid.tsx'

const atOnce = 50
export function Kanban({ act, base, table, view, rows, mayEdit, open }: ViewProps): ReactNode {
  const [more, setMore] = useState<Readonly<Record<string, number>>>({})
  const by = view.group === undefined ? undefined : table.fields[view.group]
  if (by?.kind !== 'choice')
    return <p className="ao-empty">A kanban needs a field with one choice for its lanes. Add one, and pick it above.</p>
  const lanes = groups(base, table, rows, by),
    all = lanes.some(({ key }) => key === '') ? lanes : [...lanes, { key: '', name: '', rows: [] }]
  const put = (record: string, lane: string, before: string | undefined) => {
    const edits: RawEdit[] = []
    if ((table.records[record]?.values[by.id] ?? '') !== lane)
      edits.push({
        edit: 'setValues',
        table: table.id,
        records: [{ id: record, values: { [by.id]: lane === '' ? null : lane } }],
      })
    // With an order of its own, the view decides where the card goes.
    if (before !== undefined && view.sorts.length === 0)
      edits.push({ edit: 'moveRecords', table: table.id, records: [record], before })
    if (edits.length > 0) act(edits, 'Move a card')
  }
  return (
    <div className="at-lanes">
      {all.map((lane) => {
        const option = by.options.find(({ id }) => id === lane.key),
          count = more[lane.key] ?? atOnce
        return (
          <section
            key={lane.key}
            className="at-lane"
            aria-label={option?.name ?? `No ${by.name}`}
            onDragOver={allowDrop}
            onDrop={(event) => {
              const id = dropped(event)
              if (id !== undefined) put(id, lane.key, undefined)
            }}
          >
            <header>
              {option === undefined ? (
                <span className="ao-quiet">No {by.name}</span>
              ) : (
                <span className="at-chip" data-color={option.color}>
                  {option.name}
                </span>
              )}
              <span className="ao-quiet">{lane.rows.length}</span>
            </header>
            <div className="at-lane-cards">
              {lane.rows.slice(0, count).map((row) => (
                <Card
                  key={row.id}
                  base={base}
                  table={table}
                  view={view}
                  row={row}
                  mayDrag={mayEdit}
                  open={open}
                  drop={(record) => put(record, lane.key, row.id)}
                />
              ))}
              {lane.rows.length <= count ? null : (
                <Press
                  says={`Show more (${lane.rows.length - count})`}
                  onPress={() => setMore({ ...more, [lane.key]: count + atOnce })}
                />
              )}
              {!mayEdit ? null : (
                <Press
                  icon="plus"
                  says="Add"
                  onPress={() => {
                    const id = `r_${newId()}`,
                      values = { ...startValues(table, view), ...(lane.key === '' ? {} : { [by.id]: lane.key }) }
                    if (act([{ edit: 'addRecords', table: table.id, records: [{ id, values }] }], 'Add a card'))
                      open(id)
                  }}
                />
              )}
            </div>
          </section>
        )
      })}
    </div>
  )
}
