import type { Row, Table } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { Press } from '../controls/press.tsx'
import type { BaseHost, BaseView } from '../host.ts'
import { paged, useResource } from '../resource.ts'
import { say, sayWhen } from '../words/say.ts'

const whats = () => ({ added: say('Added'), changed: say('Changed'), deleted: say('Deleted') }) as const
/** Who changed what in one record. It reads again when the record changes and that is saved. */
export function RecordHistory({
  load,
  view: { waiting },
  table,
  row,
}: {
  readonly load: NonNullable<BaseHost['recordHistory']>
  readonly view: BaseView
  readonly table: Table
  readonly row: Row
}): ReactNode {
  const read = () =>
    paged(async (before) => {
      const { changes, next } = await load(table.id, row.id, before)
      return { items: changes, next }
    })
  const [shown, show] = useState(() => ({ row, list: read() }))
  if (waiting === 0 && shown.row !== row) show({ row, list: read() })
  const { value, error } = useResource(shown.list.all)
  return (
    <section className="ao-panel-part" aria-label={say('History of this record')}>
      <h3 className="ao-panel-title">{say('History')}</h3>
      {error === undefined ? null : (
        <p role="alert" className="ao-wrong">
          {error}
        </p>
      )}
      <ul className="ao-list at-history">
        {value?.items.map(({ id, what, says, byName, via, at, fields }) => (
          <li key={id} title={says}>
            <b>{byName}</b>
            {via === 'agent' ? <span className="ao-said">{say('Agent')}</span> : null}
            <span className="ao-quiet">
              {whats()[what]} {sayWhen(at)}
            </span>
            {fields.map(({ field, before, after }) => (
              <p key={field}>
                {field}: {before === '' ? null : <del>{before}</del>} {after === '' ? null : <ins>{after}</ins>}
              </p>
            ))}
          </li>
        ))}
      </ul>
      {value?.hasMore === true ? <Press says={say('Show older')} onPress={() => void shown.list.more()} /> : null}
    </section>
  )
}
