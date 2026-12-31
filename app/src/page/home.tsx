import { ChooseFiles, Press, roleNames, say } from '@agent-tables/react'
import { NotDone, tryToSend } from '@agent-tables/react/send'
import { Effect } from 'effect'
import { type ReactNode, useState } from 'react'
import { AgentKeys } from './agent-keys.tsx'
import { Bell } from './inbox.tsx'
import { LanguageChoice } from './language.tsx'
import { Form, useAction, Wrong, when } from './parts.tsx'
import { Resource, useResource } from './resource.ts'
import { ask, type Bases, list, type Me, made, nothing, type Person } from './server.ts'

const bases = new Resource<Bases>(() => ask('GET', '/api/bases', list))
/** Rejects with a reason for people if it is no file of a base. */
const jsonIn = (file: File): Promise<unknown> =>
  file.text().then((text) =>
    Effect.runPromise(
      Effect.try({
        try: (): unknown => JSON.parse(text),
        catch: () =>
          new NotDone({
            status: 0,
            message: say('Choose a base file: the one that Export gives as "The whole base as a file"'),
          }),
      }),
    ),
  )
export const openBase = (id: string): void => {
  location.hash = id
}
/** The page starts anew, so nothing of this person stays in it. */
const signOut = (): Promise<void> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const came = yield* tryToSend('/access/signout', { method: 'POST' })
      if (came?.ok !== true)
        return yield* new NotDone({ status: 0, message: say('There is no connection to the server') })
      return location.replace('/')
    }),
  )
export function Home({
  me,
  organizations,
}: {
  readonly me: Person
  readonly organizations: Me['organizations']
}): ReactNode {
  const { value, error } = useResource(bases)
  const [shows, show] = useState<'keys' | 'deleted'>()
  const [organization, setOrganization] = useState(organizations[0]?.id)
  const action = useAction()
  const change = (method: string, path: string, body?: unknown) =>
    action.run(async () => {
      await ask(method, path, nothing, body)
      await bases.refresh()
    })
  const importTo = `/api/bases/import${organization === undefined ? '' : `?${new URLSearchParams({ organization })}`}`
  return (
    <main className="ao aw-home">
      <header className="aw-row">
        <h1>Agent Tables</h1>
        <span className="ao-spread" />
        <Press icon="robot" says={say('Agents')} onPress={() => show('keys')} />
        <Bell me={me.id} />
        <LanguageChoice />
        <span className="ao-quiet">{me.name}</span>
        <Press says={say('Sign out')} onPress={() => void action.run(signOut)} />
      </header>
      <Form
        onSend={(fields) =>
          void action.run(async () =>
            openBase((await ask('POST', '/api/bases', made, { title: fields.get('title'), organization })).id),
          )
        }
      >
        <span className="aw-row">
          <input
            name="title"
            className="ao-input aw-title"
            required
            maxLength={200}
            aria-label={say('Name of the new base')}
            placeholder={say('Name of a new base')}
          />
          {organizations.length < 2 ? null : (
            <select
              className="ao-input"
              aria-label={say('Organization of the new base')}
              value={organization}
              onChange={(event) => setOrganization(event.currentTarget.value)}
            >
              {organizations.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          )}
          <button type="submit" className="ao-press" data-look="main" disabled={action.busy}>
            {say('Create base')}
          </button>
          <ChooseFiles
            says={say('Import a base')}
            accept=".json,application/json"
            off={action.busy}
            onFiles={([file]) => {
              if (file !== undefined)
                void action.run(async () => openBase((await ask('POST', importTo, made, await jsonIn(file))).id))
            }}
          />
        </span>
      </Form>
      <Wrong error={action.error ?? error} />
      {value === undefined ? null : value.bases.length === 0 ? (
        <p className="ao-empty">{say('Your bases and the ones shared with you appear here.')}</p>
      ) : (
        <ul className="aw-bases">
          {value.bases.map(({ id, title, updated, role }) => (
            <li key={id}>
              <a href={`#${id}`}>
                <b>{title}</b>
                <span>
                  {when(updated)}
                  {role === 'owner' ? '' : ` · ${roleNames()[role]}`}
                </span>
              </a>
              <Press
                says={say('Copy')}
                onPress={() =>
                  void change('POST', `/api/bases/${id}/duplicate`, { title: `${title} (copy)`.slice(-200) })
                }
              />
              {role === 'owner' ? (
                <Press says={say('Delete')} onPress={() => void change('DELETE', `/api/bases/${id}`)} />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {value === undefined || value.deleted.length === 0 ? null : (
        <section>
          <Press
            says={
              shows === 'deleted'
                ? say('Hide deleted bases')
                : say('Deleted bases ({count})', { count: value.deleted.length })
            }
            onPress={() => show(shows === 'deleted' ? undefined : 'deleted')}
          />
          {shows !== 'deleted' ? null : (
            <ul className="aw-bases">
              {value.deleted.map(({ id, title, deleted }) => (
                <li key={id}>
                  <span>
                    <b>{title}</b>
                    <span>{say('Deleted {when}', { when: when(deleted) })}</span>
                  </span>
                  <Press says={say('Bring back')} onPress={() => void change('POST', `/api/bases/${id}/bring-back`)} />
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
