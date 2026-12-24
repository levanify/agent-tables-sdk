import { roles } from '@agent-whiteboard/engine'
import { Press } from '@agent-whiteboard/react'
import { type ReactNode, useState } from 'react'
import { CopyField, Dialog, Form, useAction, Wrong } from './parts.tsx'
import { Resource, useResource } from './resource.ts'
import { ask, invited, members, nothing } from './server.ts'

const may = { viewer: 'can look', commenter: 'can comment', editor: 'can edit', owner: 'owns it' } as const
export function Sharing({
  board,
  me,
  isOwner,
  close,
}: {
  readonly board: string
  readonly me: string
  readonly isOwner: boolean
  readonly close: () => void
}): ReactNode {
  const path = `/api/boards/${board}/members`
  const [people] = useState(() => new Resource(() => ask('GET', path, members)))
  const { value, error } = useResource(people)
  const [invite, setInvite] = useState<string>()
  const action = useAction()
  const give = (email: unknown, role: unknown) =>
    action.run(async () => {
      setInvite((await ask('POST', path, invited, { email, role })).invite)
      await people.refresh()
    })
  return (
    <Dialog title="Share" close={close}>
      {isOwner ? (
        <Form
          onSend={(fields, form) => {
            void give(fields.get('email'), fields.get('role')).then(() => form.reset())
          }}
        >
          <span className="aw-row">
            <input
              name="email"
              type="email"
              className="ao-input aw-title"
              required
              aria-label="Email address"
              placeholder="Email address"
            />
            <select name="role" className="ao-input" aria-label="Access" defaultValue="editor">
              {roles.map((role) => (
                <option key={role} value={role}>
                  {may[role]}
                </option>
              ))}
            </select>
            <button type="submit" className="ao-press" data-look="main" disabled={action.busy}>
              Share
            </button>
          </span>
        </Form>
      ) : null}
      {invite === undefined ? null : (
        <CopyField label="They have no account yet. Send them this link, which works for 14 days" value={invite} />
      )}
      <Wrong error={action.error ?? error} />
      <ul className="aw-boards">
        {value?.members.map(({ id, name, email, role }) => (
          <li key={id}>
            <span>
              <b>
                {name}
                {id === me ? ' (you)' : ''}
              </b>
              <span>{email}</span>
            </span>
            {isOwner && id !== me ? (
              <select
                className="ao-input"
                aria-label={`Access of ${name}`}
                value={role}
                onChange={(event) => void give(email, event.currentTarget.value)}
              >
                {roles.map((one) => (
                  <option key={one} value={one}>
                    {may[one]}
                  </option>
                ))}
              </select>
            ) : (
              <span className="ao-quiet">{may[role]}</span>
            )}
            {isOwner && id !== me ? (
              <Press
                says="Remove"
                onPress={() =>
                  void action.run(async () => {
                    await ask('DELETE', `${path}/${id}`, nothing)
                    await people.refresh()
                  })
                }
              />
            ) : null}
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
