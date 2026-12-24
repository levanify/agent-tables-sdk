import { atLeast, opensAsApp } from '@agent-tables/engine'
import { BaseApp, type LiveBase, type Opened, say } from '@agent-tables/react'
import { type ReactNode, useSyncExternalStore } from 'react'
import { ended, extensions, Notices, stateOf } from './base-page.tsx'
import { Bell } from './inbox.tsx'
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
    { id, role, closed, me } = view,
    isSaved = closed === undefined && view.connected && view.waiting === 0
  return (
    <div className="ao aw-base">
      <Wrong error={closed === undefined ? undefined : ended()[closed]} />
      <Notices base={base} notices={view.notices} />
      <BaseApp
        host={base}
        page={page}
        start={start}
        extensions={extensions}
        goTo={(next) => {
          location.hash = `app/${id}/${next}`
        }}
        foot={
          <>
            <Bell me={me.id} />
            <a href="#">{say('All bases')}</a>
            {opensAsApp(view.base, role) ? null : (
              <a href={`#${id}`}>{atLeast(role, 'editor') ? say('Edit this app') : say('Open the base')}</a>
            )}
            <span className="ao-said" role="status">
              {isSaved ? null : stateOf(view)}
            </span>
          </>
        }
      />
    </div>
  )
}
