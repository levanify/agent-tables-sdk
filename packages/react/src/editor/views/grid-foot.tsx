import { type Base, cell, type Field, type Row, type Table } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { Press } from '../../controls/press.tsx'
import { say, sayCount } from '../../words/say.ts'

const mostAdded = 100_000
export function GridFoot({
  base,
  table,
  count,
  rows,
  fields,
  remove,
  more,
}: {
  readonly base: Base
  readonly table: Table
  readonly count: number
  readonly rows: readonly Row[]
  readonly fields: readonly Field[]
  readonly remove: (() => void) | undefined
  /** What else can be done with the rows that are chosen. */
  readonly more?: ReactNode
}): ReactNode {
  const numbers =
    rows.length * fields.length > mostAdded
      ? []
      : rows
          .flatMap((row) =>
            fields
              .filter(({ kind }) => kind !== 'counter' && kind !== 'duration')
              .map((field) => cell(base, table, row, field)),
          )
          .filter((value) => typeof value === 'number')
  const sum = numbers.reduce((total, value) => total + value, 0)
  // The way that the cells above are written.
  const shown = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 })
  return (
    <footer className="at-foot">
      <span>{sayCount(count, '{count} record', '{count} records')}</span>
      {numbers.length < 2 ? null : (
        <span>{say('Sum {sum} · Average {average}', { sum: shown(sum), average: shown(sum / numbers.length) })}</span>
      )}
      <span className="ao-spread" />
      {more}
      {remove === undefined ? null : (
        <Press icon="bin" says={sayCount(rows.length, 'Delete record', 'Delete {count} records')} onPress={remove} />
      )}
    </footer>
  )
}
