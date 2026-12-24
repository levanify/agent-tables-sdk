import { type Base, cell, type Field, type Row, type Table } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { Press } from '../../controls/press.tsx'

const mostAdded = 100_000
export function GridFoot({
  base,
  table,
  count,
  rows,
  fields,
  remove,
}: {
  readonly base: Base
  readonly table: Table
  readonly count: number
  readonly rows: readonly Row[]
  readonly fields: readonly Field[]
  readonly remove: (() => void) | undefined
}): ReactNode {
  const numbers =
    rows.length * fields.length > mostAdded
      ? []
      : rows
          .flatMap((row) =>
            fields.filter(({ kind }) => kind !== 'counter').map((field) => cell(base, table, row, field)),
          )
          .filter((value) => typeof value === 'number')
  const sum = numbers.reduce((total, value) => total + value, 0)
  const shown = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 })
  return (
    <footer className="at-foot">
      <span>
        {count.toLocaleString('en-US')} {count === 1 ? 'record' : 'records'}
      </span>
      {numbers.length < 2 ? null : (
        <span>
          Sum {shown(sum)} · Average {shown(sum / numbers.length)}
        </span>
      )}
      <span className="ao-spread" />
      {remove === undefined ? null : (
        <Press
          icon="bin"
          says={rows.length === 1 ? 'Delete record' : `Delete ${rows.length} records`}
          onPress={remove}
        />
      )}
    </footer>
  )
}
