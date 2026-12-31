import type { InTrash } from '@agent-tables/engine'
import { Effect } from 'effect'
import { type ReactNode, useState } from 'react'
import { Dialog } from '../../controls/dialog.tsx'
import { Press } from '../../controls/press.tsx'
import type { BaseHost } from '../../host.ts'
import { program, useProgram } from '../../program.ts'
import { paged, tried, useResource } from '../../resource.ts'
import { say, sayWhen } from '../../words/say.ts'
import { readyIn, start, update } from './trash-state.ts'

const kindNames = (): Readonly<Record<InTrash['kind'], string>> => ({
  table: say('Table'),
  record: say('Record'),
  field: say('Field'),
  view: say('View'),
})
/** What was deleted in the last 30 days, and a way back for it. */
export function Trash({
  load,
  bringBack,
  close,
}: {
  readonly load: NonNullable<BaseHost['trash']>
  readonly bringBack: NonNullable<BaseHost['bringBack']>
  readonly close: () => void
}): ReactNode {
  const [list] = useState(() => paged(load))
  const { value, error } = useResource(list.all)
  const [model, tell] = useProgram(() =>
    program(start, update, ({ items, says }, tell) =>
      tried(() => bringBack(items)).pipe(
        Effect.tap((missing) => Effect.sync(() => tell({ is: 'brought back', says, missing }))),
        Effect.andThen(Effect.promise(list.all.refresh)),
        Effect.match({
          onSuccess: () => tell({ is: 'read again' }),
          onFailure: (problem) => tell({ is: 'not brought back', problem }),
        }),
      ),
    ),
  )
  const items = value?.items ?? [],
    ready = readyIn(model, items)
  return (
    <Dialog
      title={say('Trash')}
      wide
      close={close}
      done={() => tell({ is: 'bring back', from: items })}
      doneSays={ready.length < 2 ? say('Bring back') : say('Bring back {count}', { count: ready.length })}
      problem={model.problem ?? error}
    >
      <p className="ao-quiet">{say('Tables, records, fields and views that were deleted in the last 30 days.')}</p>
      <div role="status">
        {model.told.map((line, at) => (
          // The first line says what came back, the others what did not.
          <p key={line} className={at === 0 ? undefined : 'ao-quiet'}>
            {line}
          </p>
        ))}
      </div>
      {value !== undefined && items.length === 0 ? <p className="ao-empty">{say('The trash is empty')}</p> : null}
      <ul className="ao-list at-long at-ticks">
        {items.map(({ item, kind, name, table = '', byName, at }) => (
          <li key={item}>
            <label>
              <input
                type="checkbox"
                checked={model.chosen.includes(item)}
                onChange={(event) => tell({ is: 'choose', item, on: event.currentTarget.checked })}
              />
              <span className="at-change">
                <span>{name === '' ? say('No name') : name}</span>
                <span className="ao-quiet">
                  {table === '' ? kindNames()[kind] : say('{kind} of {table}', { kind: kindNames()[kind], table })} ·{' '}
                  {byName} · {sayWhen(at)}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {value?.hasMore === true ? <Press says={say('Show older')} onPress={() => void list.more()} /> : null}
    </Dialog>
  )
}
