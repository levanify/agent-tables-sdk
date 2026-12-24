import { type Base, duplicates, fieldsOf, nameField, nameOf, type Row, type Table } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import type { Act } from '../../cells/input.tsx'
import { Dialog } from '../../controls/dialog.tsx'
import { Press } from '../../controls/press.tsx'
import { Merge } from './merge.tsx'

const atOnce = 50
/** Finds records of a view that have the same values, and offers to merge each group. */
export function Duplicates({
  act,
  base,
  table,
  rows,
  open,
  close,
}: {
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly rows: readonly Row[]
  readonly open: (record: string) => void
  readonly close: () => void
}): ReactNode {
  const first = nameField(table)
  const [chosen, choose] = useState<readonly string[]>(first === undefined ? [] : [first.id]),
    [isLoose, setLoose] = useState(true),
    [count, setCount] = useState(atOnce),
    [merging, merge] = useState<readonly string[]>()
  const fields = fieldsOf(table),
    by = fields.filter(({ id }) => chosen.includes(id)),
    groups = by.length === 0 ? [] : duplicates(base, table, rows, by, isLoose)
  return (
    <>
      <Dialog title="Find duplicates" wide close={close}>
        <fieldset className="at-options at-ticks">
          <legend>Records with the same</legend>
          {fields.map(({ id, name }) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={chosen.includes(id)}
                onChange={(event) =>
                  choose(event.currentTarget.checked ? [...chosen, id] : chosen.filter((one) => one !== id))
                }
              />
              {name}
            </label>
          ))}
        </fieldset>
        <label className="at-tick">
          <input type="checkbox" checked={isLoose} onChange={(event) => setLoose(event.currentTarget.checked)} />
          Ignore capitals and spaces
        </label>
        <p role="status">
          {by.length === 0
            ? 'Choose a field to compare'
            : groups.length === 0
              ? 'No duplicates in this view'
              : `${groups.length.toLocaleString('en-US')} ${groups.length === 1 ? 'group' : 'groups'} of duplicates`}
        </p>
        <ul className="ao-list at-long">
          {groups.slice(0, count).map((group) => (
            <li key={group[0]?.id} className="ao-row">
              <span className="at-chips">
                {group.slice(0, 10).map(({ id, number }) => (
                  <button
                    key={id}
                    type="button"
                    className="at-chip at-record-chip"
                    onClick={() => {
                      close()
                      open(id)
                    }}
                  >
                    #{number} {nameOf(base, table, id)}
                  </button>
                ))}
                {group.length > 10 ? <span className="ao-quiet">+{group.length - 10}</span> : null}
              </span>
              {/* A merge takes this many records at once. */}
              <Press says="Merge" look="plain" onPress={() => merge(group.slice(0, 100).map(({ id }) => id))} />
            </li>
          ))}
        </ul>
        {groups.length <= count ? null : (
          <Press says={`Show more (${groups.length - count})`} onPress={() => setCount(count + atOnce)} />
        )}
      </Dialog>
      {merging === undefined ? null : (
        <Merge act={act} base={base} table={table} records={merging} close={() => merge(undefined)} />
      )}
    </>
  )
}
