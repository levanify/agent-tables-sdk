import { atLeast, opensAsApp } from '@agent-tables/engine'
import { BaseApp, type LiveBase, type Opened } from '@agent-tables/react'
import { type ReactNode, useSyncExternalStore } from 'react'
import { ended, Notices, stateOf } from './base-page.tsx'
import { Wrong } from './parts.tsx'

/** A base as an app: only its pages, at an address of their own. */
export function AppPage({
  base,
  page,
  start,
}: {
  readonly base: LiveBase
  readonly page: string | undefined
  readonly start: Opened | undefined
}): ReactNode {
  const view = useSyncExternalStore(base.subscribe, base.view),
    { id, role, closed } = view,
    state = stateOf(view)
  return (
    <div className="ao aw-base">
      <Wrong error={closed === undefined ? undefined : ended[closed]} />
      <Notices base={base} notices={view.notices} />
      <BaseApp
        host={base}
        page={page}
        start={start}
        goTo={(next) => {
          location.hash = `app/${id}/${next}`
        }}
        foot={
          <>
            <a href="#">All bases</a>
            {opensAsApp(view.base, role) ? null : (
              <a href={`#${id}`}>{atLeast(role, 'editor') ? 'Edit this app' : 'Open the base'}</a>
            )}
            <span className="ao-said" role="status">
              {state === 'Saved' ? null : state}
            </span>
          </>
        }
      />
    </div>
  )
}
