import { type ReactNode, useState } from 'react'
import { useMayWrite } from '../../cells/base-now.ts'
import { Press } from '../../controls/press.tsx'
import { newId } from '../../host.ts'
import { say } from '../../words/say.ts'
import { startValues } from '../fields.ts'
import { Card } from './card.tsx'
import type { ViewProps } from './grid.tsx'

const atOnce = 100
export function Gallery({ act, base, table, view, rows, mayEdit, open, paper }: ViewProps): ReactNode {
  const [count, setCount] = useState(paper === undefined ? atOnce : rows.length),
    mayWrite = useMayWrite()
  return (
    <div className="at-scroll">
      <div className="at-gallery" data-size={view.cards}>
        {rows.slice(0, count).map((row) => (
          <Card key={row.id} base={base} table={table} view={view} row={row} mayDrag={false} open={open} />
        ))}
      </div>
      <div className="at-after">
        {rows.length <= count ? null : (
          <Press
            look="plain"
            says={say('Show more ({count})', { count: rows.length - count })}
            onPress={() => setCount(count + atOnce)}
          />
        )}
        {!mayEdit || table.source !== undefined ? null : (
          <Press
            icon="plus"
            says={say('Add a record')}
            onPress={() => {
              const id = `r_${newId()}`
              if (
                act(
                  [
                    {
                      edit: 'addRecords',
                      table: table.id,
                      records: [{ id, values: startValues(table, view, base, mayWrite) }],
                    },
                  ],
                  'Add a record',
                )
              )
                open(id)
            }}
          />
        )}
      </div>
    </div>
  )
}
