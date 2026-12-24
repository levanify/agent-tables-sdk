import { roles } from '@agent-tables/engine'
import { Press, say } from '@agent-tables/react'
import { type ReactNode, useState } from 'react'
import { CopyField, Dialog, Form, useAction, Wrong } from './parts.tsx'
import { Resource, useResource } from './resource.ts'
import { ask, invited, members, nothing } from './server.ts'

const may = () =>
  ({
    viewer: say('can look'),
    commenter: say('can comment'),
    editor: say('can edit'),
    owner: say('owns it'),
  }) as const
export function Sharing({
  base,
  me,
  isOwner,
  close,
}: {
  readonly base: string
  readonly me: string
  readonly isOwner: boolean
  readonly close: () => void
}): ReactNode {
  const path = `/api/bases/${base}/members`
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
    <Dialog title={say('Share')} close={close}>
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
              aria-label={say('Email address')}
              placeholder={say('Email address')}
            />
            <select name="role" className="ao-input" aria-label={say('Access')} defaultValue="editor">
              {roles.map((role) => (
                <option key={role} value={role}>
                  {may()[role]}
                </option>
              ))}
            </select>
            <button type="submit" className="ao-press" data-look="main" disabled={action.busy}>
              {say('Share')}
            </button>
          </span>
        </Form>
      ) : null}
      {invite === undefined ? null : (
        <CopyField
          label={say('They have no account yet. Send them this link, which works for 14 days')}
          value={invite}
        />
      )}
      <Wrong error={action.error ?? error} />
      <ul className="aw-bases">
        {value?.members.map(({ id, name, email, role }) => (
          <li key={id}>
            <span>
              <b>{id === me ? say('{name} (you)', { name }) : name}</b>
              <span>{email}</span>
            </span>
            {isOwner && id !== me ? (
              <select
                className="ao-input"
                aria-label={say('Access of {name}', { name })}
                value={role}
                onChange={(event) => void give(email, event.currentTarget.value)}
              >
                {roles.map((one) => (
                  <option key={one} value={one}>
                    {may()[one]}
                  </option>
                ))}
              </select>
            ) : (
              <span className="ao-quiet">{may()[role]}</span>
            )}
            {isOwner && id !== me ? (
              <Press
                says={say('Remove')}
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
