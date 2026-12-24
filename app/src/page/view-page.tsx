import { SharedView, say, type VisitedView } from '@agent-tables/react'
import { type ReactNode, useSyncExternalStore } from 'react'
import { Form, useAction, Wrong } from './parts.tsx'

/** A view that somebody shared by a link. */
export function ViewPage({ visited }: { readonly visited: VisitedView }): ReactNode {
  const { connected } = useSyncExternalStore(visited.subscribe, visited.view, visited.view),
    action = useAction()
  if (visited.problem !== undefined)
    return (
      <main className="ao aw-door">
        <h1>{say('Shared view')}</h1>
        <p role="alert">{visited.problem}</p>
      </main>
    )
  if (visited.isLocked)
    return (
      <main className="ao aw-door">
        <h1>{say('Shared view')}</h1>
        <p>{say('This view needs a password.')}</p>
        <Form onSend={(fields) => void action.run(() => visited.unlock(String(fields.get('password'))))}>
          <label className="ao-field">
            {say('Password')}
            <input className="ao-input" name="password" type="password" required maxLength={200} />
          </label>
          <Wrong error={action.error} />
          <button type="submit" className="ao-press" data-look="main" disabled={action.busy}>
            {say('Open')}
          </button>
        </Form>
      </main>
    )
  return (
    <div className="ao aw-base">
      {connected ? null : (
        <p className="aw-notice" role="status">
          {say('There is no connection to the server. This is how it was the last time.')}
        </p>
      )}
      <SharedView host={visited} />
    </div>
  )
}
