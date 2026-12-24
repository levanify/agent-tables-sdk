import { Press, say } from '@agent-tables/react'
import { type ReactNode, useState } from 'react'
import { Dialog, useAction, Wrong, when } from './parts.tsx'
import { Resource, useResource } from './resource.ts'
import { ask, history, nothing } from './server.ts'

export function History({
  base,
  isEditor,
  close,
}: {
  readonly base: string
  readonly isEditor: boolean
  readonly close: () => void
}): ReactNode {
  const path = `/api/bases/${base}`
  const [changes] = useState(() => new Resource(() => ask('GET', `${path}/history`, history)))
  const { value, error } = useResource(changes)
  const [older, setOlder] = useState<NonNullable<typeof value>['changes']>([])
  const action = useAction()
  const all = [...(value?.changes ?? []), ...older],
    last = all.at(-1)
  return (
    <Dialog title={say('History')} close={close}>
      <Wrong error={action.error ?? error} />
      {value?.changes.length === 0 ? <p className="ao-empty">{say('Nothing has changed yet')}</p> : null}
      <ul className="aw-bases aw-long">
        {all.map(({ id, revision, byName, at, says }, place) => (
          <li key={id}>
            <span>
              <b>{says}</b>
              <span>
                {byName} · {when(at)}
              </span>
            </span>
            {isEditor && place > 0 ? (
              <Press
                says={say('Restore')}
                off={action.busy}
                onPress={() =>
                  void action.run(async () => {
                    await ask('POST', `${path}/restore`, nothing, { revision, changeId: crypto.randomUUID() })
                    close()
                  })
                }
              />
            ) : null}
          </li>
        ))}
      </ul>
      {last !== undefined && last.revision > 1 ? (
        <Press
          says={say('Show older')}
          off={action.busy}
          onPress={() =>
            void action.run(async () => {
              const more = await ask('GET', `${path}/history?before=${last.revision}`, history)
              setOlder([...older, ...more.changes])
            })
          }
        />
      ) : null}
    </Dialog>
  )
}
