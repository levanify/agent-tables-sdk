import { type ReactNode, useState } from 'react'
import { Dialog } from '../../controls/dialog.tsx'
import { Press } from '../../controls/press.tsx'
import type { BaseHost } from '../../host.ts'
import { messageOf, paged, useResource } from '../../resource.ts'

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
  const [chosen, choose] = useState<readonly string[]>([]),
    [busy, setBusy] = useState(false),
    [problem, setProblem] = useState<string>(),
    [said, say] = useState<readonly string[]>([])
  const items = value?.items ?? [],
    ready = items.filter(({ item }) => chosen.includes(item))
  const back = async () => {
    if (busy || ready.length === 0) return
    setBusy(true)
    setProblem(undefined)
    const many = `Brought back ${ready.length === 1 ? ready[0]?.name || 'a record' : `${ready.length} things`}.`
    try {
      const missing = await bringBack(ready.map(({ item }) => item))
      say([missing.length === 0 ? many : `${many} This is missing:`, ...missing])
      choose([])
      await list.all.refresh()
    } catch (error) {
      setProblem(messageOf(error))
    }
    setBusy(false)
  }
  return (
    <Dialog
      title="Trash"
      wide
      close={close}
      done={() => void back()}
      doneSays={ready.length < 2 ? 'Bring back' : `Bring back ${ready.length}`}
      problem={problem ?? error}
    >
      <p className="ao-quiet">Tables, records, fields and views that were deleted in the last 30 days.</p>
      <div role="status">
        {said.map((line, at) => (
          // The first line says what came back, the others what did not.
          <p key={line} className={at === 0 ? undefined : 'ao-quiet'}>
            {line}
          </p>
        ))}
      </div>
      {value !== undefined && items.length === 0 ? <p className="ao-empty">The trash is empty</p> : null}
      <ul className="ao-list at-long at-ticks">
        {items.map(({ item, kind, name, table = '', byName, at }) => (
          <li key={item}>
            <label>
              <input
                type="checkbox"
                checked={chosen.includes(item)}
                onChange={(event) =>
                  choose(event.currentTarget.checked ? [...chosen, item] : chosen.filter((one) => one !== item))
                }
              />
              <span className="at-change">
                <span>{name === '' ? 'No name' : name}</span>
                <span className="ao-quiet">
                  {kind[0]?.toUpperCase()}
                  {kind.slice(1)}
                  {table === '' ? '' : ` of ${table}`} · {byName} ·{' '}
                  {new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {value?.hasMore === true ? <Press says="Show older" onPress={() => void list.more()} /> : null}
    </Dialog>
  )
}
