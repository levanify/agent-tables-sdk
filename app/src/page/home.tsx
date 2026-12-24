import { Press } from '@agent-whiteboard/react'
import { type ReactNode, useState } from 'react'
import { AgentKeys } from './agent-keys.tsx'
import { Form, useAction, Wrong, when } from './parts.tsx'
import { Resource, useResource } from './resource.ts'
import { ask, type Boards, list, made, nothing, type Person } from './server.ts'

const boards = new Resource<Boards>(() => ask('GET', '/api/boards', list))
export const openBoard = (id: string): void => {
  location.hash = id
}
export function Home({ me, signOut }: { readonly me: Person; readonly signOut: () => void }): ReactNode {
  const { value, error } = useResource(boards)
  const [shows, show] = useState<'keys' | 'deleted'>()
  const action = useAction()
  const change = (method: string, path: string, body?: unknown) =>
    action.run(async () => {
      await ask(method, path, nothing, body)
      await boards.refresh()
    })
  return (
    <main className="ao aw-home">
      <header className="aw-row">
        <h1>Agent Whiteboard</h1>
        <span className="ao-spread" />
        <Press icon="robot" says="Agents" onPress={() => show('keys')} />
        <span className="ao-quiet">{me.name}</span>
        <Press says="Sign out" onPress={signOut} />
      </header>
      <Form
        onSend={(fields) =>
          void action.run(async () =>
            openBoard((await ask('POST', '/api/boards', made, { title: fields.get('title') })).id),
          )
        }
      >
        <span className="aw-row">
          <input
            name="title"
            className="ao-input aw-title"
            required
            maxLength={200}
            aria-label="Name of the new board"
            placeholder="Name of a new board"
          />
          <button type="submit" className="ao-press" data-look="main" disabled={action.busy}>
            Create board
          </button>
        </span>
      </Form>
      <Wrong error={action.error ?? error} />
      {value === undefined ? null : value.boards.length === 0 ? (
        <p className="ao-empty">Your boards and the ones shared with you appear here.</p>
      ) : (
        <ul className="aw-boards">
          {value.boards.map(({ id, title, updated, role }) => (
            <li key={id}>
              <a href={`#${id}`}>
                <b>{title}</b>
                <span>
                  {when(updated)}
                  {role === 'owner' ? '' : ` · ${role}`}
                </span>
              </a>
              <Press
                says="Copy"
                onPress={() =>
                  void change('POST', `/api/boards/${id}/duplicate`, { title: `${title} (copy)`.slice(-200) })
                }
              />
              {role === 'owner' ? (
                <Press says="Delete" onPress={() => void change('DELETE', `/api/boards/${id}`)} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {value === undefined || value.deleted.length === 0 ? null : (
        <section>
          <Press
            says={shows === 'deleted' ? 'Hide deleted boards' : `Deleted boards (${value.deleted.length})`}
            onPress={() => show(shows === 'deleted' ? undefined : 'deleted')}
          />
          {shows !== 'deleted' ? null : (
            <ul className="aw-boards">
              {value.deleted.map(({ id, title, deleted }) => (
                <li key={id}>
                  <span>
                    <b>{title}</b>
                    <span>Deleted {when(deleted)}</span>
                  </span>
                  <Press says="Bring back" onPress={() => void change('POST', `/api/boards/${id}/bring-back`)} />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {shows === 'keys' ? <AgentKeys close={() => show(undefined)} /> : null}
    </main>
  )
}
