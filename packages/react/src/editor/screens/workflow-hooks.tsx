import { type ReactNode, useState } from 'react'
import { Press } from '../../controls/press.tsx'
import type { BaseHost, ChangeHook } from '../../host.ts'
import { messageOf, Resource, useResource } from '../../resource.ts'
import { say } from '../../words/say.ts'

/** Programs that hear about every change of the base. They are added over the API, and can be removed here. */
export function ChangeHooks({ host, mayEdit }: { readonly host: BaseHost; readonly mayEdit: boolean }): ReactNode {
  const { changeHooks } = host,
    [hooks] = useState(() => (changeHooks === undefined ? undefined : new Resource(changeHooks)))
  return hooks === undefined ? null : <Hooks host={host} hooks={hooks} mayEdit={mayEdit} />
}
function Hooks({
  host,
  hooks,
  mayEdit,
}: {
  readonly host: BaseHost
  readonly hooks: Resource<readonly ChangeHook[]>
  readonly mayEdit: boolean
}): ReactNode {
  const { value = [] } = useResource(hooks),
    { removeChangeHook } = host
  if (value.length === 0) return null
  return (
    <details className="at-secrets">
      <summary>{say('Programs that hear about changes in this base')}</summary>
      <ul className="ao-list">
        {value.map((one) => (
          <li key={one.hook} className="ao-row">
            <span>{aboutHook(one)}</span>
            {mayEdit && removeChangeHook !== undefined ? (
              <Press
                says={say('Remove {host}', { host: one.host })}
                onPress={() =>
                  void removeChangeHook(one.hook).then(hooks.refresh, (error: unknown) => host.say(messageOf(error)))
                }
              />
            ) : null}
          </li>
        ))}
      </ul>
    </details>
  )
}
function aboutHook({ host, table, addedBy, problem, stopped }: ChangeHook): string {
  const what =
    table === undefined
      ? say('{host}, added by {name}', { host, name: addedBy })
      : say('{host} for {table}, added by {name}', { host, table, name: addedBy })
  if (stopped !== undefined) return `${what}. ${say('It stopped: {problem}', { problem: stopped })}`
  return problem === undefined ? what : `${what}. ${say('Trying again: {problem}', { problem })}`
}
