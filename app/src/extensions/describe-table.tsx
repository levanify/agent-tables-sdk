import { recordsOf } from '@agent-tables/engine'
import type { Extension, ExtensionProps } from '@agent-tables/react'
import { say, sayCount } from '@agent-tables/react'
import { type ReactNode, useState } from 'react'
import { type AboutField, aboutFields } from './about-fields.ts'

const mostShown = 10

function DescribeTable({ base, table, rows, open }: ExtensionProps): ReactNode {
  const [isView, setView] = useState(false)
  if (table === undefined) return <p className="ao-quiet">{say('Open a table to see what is in it.')}</p>
  const all = recordsOf(table),
    records = isView ? rows : all,
    fields = aboutFields(base, table, records)
  return (
    <>
      <p>
        <b>{table.name}</b>
        <br />
        {sayCount(records.length, '{count} record', '{count} records')},{' '}
        {sayCount(fields.length, '{count} field', '{count} fields')}
      </p>
      {rows.length === all.length ? null : (
        <label className="at-tick">
          <input type="checkbox" checked={isView} onChange={(event) => setView(event.currentTarget.checked)} />
          {sayCount(rows.length, 'Only the {count} record of this view', 'Only the {count} records of this view')}
        </label>
      )}
      {fields.map((about) => (
        <OneField key={about.field.id} about={about} open={(record) => open(table.id, record)} />
      ))}
    </>
  )
}
function OneField({
  about: { field, filled, blank, different, facts, odd },
  open,
}: {
  readonly about: AboutField
  readonly open: (record: string) => void
}): ReactNode {
  return (
    <section aria-label={field.name}>
      <b>{field.name}</b>
      <br />
      <span className="ao-quiet">
        {say('{filled} filled, {blank} blank, {different} different', { filled, blank, different })}
      </span>
      {facts.map((fact) => (
        <div key={fact}>{fact}</div>
      ))}
      {odd.length === 0 ? null : (
        <details>
          <summary>{sayCount(odd.length, '{count} unusual value', '{count} unusual values')}</summary>
          <ul>
            {odd.slice(0, mostShown).map(({ record, value, why }) => (
              <li key={record}>
                <button type="button" className="ao-link-words" onClick={() => open(record)}>
                  {value}
                </button>{' '}
                <span className="ao-quiet">{why}</span>
              </li>
            ))}
          </ul>
          {odd.length <= mostShown ? null : (
            <span className="ao-quiet">{say('and {count} more', { count: odd.length - mostShown })}</span>
          )}
        </details>
      )}
    </section>
  )
}
export const describeTable: Extension = {
  id: 'describe-table',
  get name() {
    return say('Describe this table')
  },
  icon: 'sum',
  get about() {
    return say('Counts, blanks and unusual values in each field.')
  },
  panel: DescribeTable,
}
