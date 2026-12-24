import { atLeast, pagesFor } from '@agent-tables/engine'
import { BaseEditor, type BaseView, IconPress, type LiveBase, type Opened, Press, say } from '@agent-tables/react'
import { type ReactNode, useState, useSyncExternalStore } from 'react'
import { cleanText } from '../extensions/clean-text.tsx'
import { describeTable } from '../extensions/describe-table.tsx'
import { History } from './history.tsx'
import { Bell } from './inbox.tsx'
import { useAction, Wrong } from './parts.tsx'
import { ask, nothing } from './server.ts'
import { Sharing } from './sharing.tsx'

export const extensions = [describeTable, cleanText]
export const ended = () =>
  ({
    deleted: say('This base was deleted.'),
    no_access: say('You no longer have access to this base.'),
    signed_out: say('You are signed out. Sign in again to go on.'),
  }) as const
/** Whether what somebody did has reached the server. */
export const stateOf = ({ closed, connected, waiting }: BaseView): string =>
  closed !== undefined
    ? say('Closed')
    : !connected
      ? waiting === 0
        ? say('Offline')
        : say('Offline · {count} not saved', { count: waiting })
      : waiting > 0
        ? say('Saving')
        : say('Saved')
export const Notices = ({
  base,
  notices,
}: {
  readonly base: LiveBase
  readonly notices: BaseView['notices']
}): ReactNode =>
  notices.map((notice) => (
    <p key={notice.id} className="aw-row aw-notice" role="status">
      {notice.message}
      <span className="ao-spread" />
      <IconPress icon="close" says={say('Dismiss')} onPress={() => base.forget(notice.id)} />
    </p>
  ))
export function BasePage({ base, start }: { readonly base: LiveBase; readonly start: Opened | undefined }): ReactNode {
  const view = useSyncExternalStore(base.subscribe, base.view)
  const [shows, show] = useState<'sharing' | 'history'>()
  const action = useAction()
  const { id, title, role, limited, connected, closed, people, me } = view
  return (
    <div className="ao aw-base">
      <header className="aw-row aw-bar">
        <a className="ao-press" href="#" aria-label={say('All bases')}>
          {say('All bases')}
        </a>
        <input
          key={title}
          className="aw-name"
          aria-label={say('Name of the base')}
          defaultValue={title}
          maxLength={200}
          readOnly={!atLeast(role, 'editor') || limited}
          onBlur={(event) => {
            const next = event.currentTarget.value.trim()
            if (next !== '' && next !== title)
              void action.run(() => ask('PATCH', `/api/bases/${id}`, nothing, { title: next }))
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
        />
        <span className="ao-said" data-kind={connected && closed === undefined ? undefined : 'warn'} role="status">
          {stateOf(view)}
        </span>
        <span className="ao-spread" />
        {people
          .filter((person) => person.id !== me.id)
          .map((person) => (
            <span key={person.id} className="aw-face" title={person.name}>
              {person.name.slice(0, 1).toUpperCase()}
            </span>
          ))}
        {pagesFor(view.base, role).length === 0 ? null : (
          <a className="ao-press" href={`#app/${id}`}>
            {say('Open as app')}
          </a>
        )}
        <Bell me={me.id} />
        {limited ? null : <Press icon="history" says={say('History')} onPress={() => show('history')} />}
        <Press icon="share" says={say('Share')} look="plain" onPress={() => show('sharing')} />
      </header>
      <Wrong error={action.error ?? (closed === undefined ? undefined : ended()[closed])} />
      <Notices base={base} notices={view.notices} />
      <BaseEditor host={base} start={start} extensions={extensions} />
      {shows === 'sharing' ? (
        <Sharing base={id} me={me.id} isOwner={role === 'owner'} close={() => show(undefined)} />
      ) : null}
      {shows === 'history' && !limited ? (
        <History base={id} isEditor={atLeast(role, 'editor')} close={() => show(undefined)} />
      ) : null}
    </div>
  )
}
