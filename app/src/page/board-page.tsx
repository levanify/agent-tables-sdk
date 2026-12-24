import { atLeast, type FontBook } from '@agent-whiteboard/engine'
import { BoardEditor, IconPress, type LiveBoard, Press } from '@agent-whiteboard/react'
import { type ReactNode, useState, useSyncExternalStore } from 'react'
import { downloadPicture } from './download.ts'
import { History } from './history.tsx'
import { useAction, Wrong } from './parts.tsx'
import { ask, nothing } from './server.ts'
import { Sharing } from './sharing.tsx'

const ended = {
  deleted: 'This board was deleted.',
  no_access: 'You no longer have access to this board.',
  signed_out: 'You are signed out. Sign in again to go on.',
} as const
export function BoardPage({ board, fonts }: { readonly board: LiveBoard; readonly fonts: FontBook }): ReactNode {
  const view = useSyncExternalStore(board.subscribe, board.view)
  const [shows, show] = useState<'sharing' | 'history'>()
  const action = useAction()
  const { id, title, role, waiting, connected, closed, people, me } = view
  const state =
    closed !== undefined
      ? 'Closed'
      : !connected
        ? `Offline${waiting === 0 ? '' : ` · ${waiting} not saved`}`
        : waiting > 0
          ? 'Saving'
          : 'Saved'
  return (
    <div className="ao aw-board">
      <header className="aw-row aw-bar">
        <a className="ao-press" href="#" aria-label="All boards">
          All boards
        </a>
        <input
          key={title}
          className="aw-name"
          aria-label="Name of the board"
          defaultValue={title}
          maxLength={200}
          readOnly={!atLeast(role, 'editor')}
          onBlur={(event) => {
            const next = event.currentTarget.value.trim()
            if (next !== '' && next !== title)
              void action.run(() => ask('PATCH', `/api/boards/${id}`, nothing, { title: next }))
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
        />
        <span className="ao-said" data-kind={connected && closed === undefined ? undefined : 'warn'} role="status">
          {state}
        </span>
        <span className="ao-spread" />
        {people
          .filter((person) => person.id !== me?.id)
          .map((person) => (
            <span key={person.connection} className="aw-face" title={person.name}>
              {person.name.slice(0, 1).toUpperCase()}
            </span>
          ))}
        <Press icon="download" says="SVG" onPress={() => void action.run(() => downloadPicture(id, title, 'svg'))} />
        <Press icon="download" says="PNG" onPress={() => void action.run(() => downloadPicture(id, title, 'png'))} />
        <Press icon="history" says="History" onPress={() => show('history')} />
        <Press icon="share" says="Share" look="plain" onPress={() => show('sharing')} />
      </header>
      <Wrong error={action.error ?? (closed === undefined ? undefined : ended[closed])} />
      {view.notices.map((notice) => (
        <p key={notice.id} className="aw-row aw-notice" role="status">
          {notice.message}
          <span className="ao-spread" />
          <IconPress icon="close" says="Dismiss" onPress={() => board.forget(notice.id)} />
        </p>
      ))}
      <BoardEditor host={board} fonts={fonts} />
      {shows === 'sharing' ? (
        <Sharing board={id} me={me?.id ?? ''} isOwner={role === 'owner'} close={() => show(undefined)} />
      ) : null}
      {shows === 'history' ? (
        <History board={id} isEditor={atLeast(role, 'editor')} close={() => show(undefined)} />
      ) : null}
    </div>
  )
}
