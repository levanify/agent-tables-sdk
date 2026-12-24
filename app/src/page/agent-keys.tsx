import { Press, say } from '@agent-tables/react'
import { type ReactNode, useState } from 'react'
import { z } from 'zod'
import { CopyField, Dialog, Form, useAction, Wrong, when } from './parts.tsx'
import { Resource, useResource } from './resource.ts'
import { ask, keys, nothing } from './server.ts'

const mine = new Resource(() => ask('GET', '/api/keys', keys))
export function AgentKeys({ close }: { readonly close: () => void }): ReactNode {
  const { value, error } = useResource(mine)
  const [key, setKey] = useState<string>()
  const action = useAction()
  const address = `${location.origin}/mcp`
  return (
    <Dialog title={say('Agents')} close={close}>
      <p>{say('An agent with a key can open the same bases as you. It cannot share or delete them.')}</p>
      {key === undefined ? (
        <Form
          onSend={(fields) =>
            void action.run(async () => {
              const asked = { name: fields.get('name'), edits: fields.get('edits') === 'on' }
              setKey((await ask('POST', '/api/keys', z.object({ key: z.string() }), asked)).key)
              await mine.refresh()
            })
          }
        >
          <label className="ao-field">
            {say('Name of the agent')}
            <input name="name" className="ao-input" required maxLength={120} placeholder="Claude" />
          </label>
          <label className="ao-tick">
            <input name="edits" type="checkbox" defaultChecked />
            {say('May change bases')}
          </label>
          <button type="submit" className="ao-press" data-look="main" disabled={action.busy}>
            {say('Create key')}
          </button>
        </Form>
      ) : (
        <div className="aw-form">
          <p>
            <b>{say('Copy this now. The key is not shown again.')}</b>
          </p>
          <CopyField label={say('Key')} value={key} />
          <CopyField
            label="Claude Code"
            value={`claude mcp add --transport http agent-tables ${address} --header "Authorization: Bearer ${key}"`}
          />
          <CopyField label={say('Address for other agents')} value={address} />
          <Press says={say('Done')} look="plain" onPress={() => setKey(undefined)} />
        </div>
      )}
      <Wrong error={action.error ?? error} />
      <ul className="aw-bases">
        {value?.keys.map(({ id, name, edits, used }) => (
          <li key={id}>
            <span>
              <b>{name}</b>
              <span>
                {edits ? say('May change bases') : say('Reads only')} ·{' '}
                {used === null ? say('Never used') : say('Used {when}', { when: when(used) })}
              </span>
            </span>
            <Press
              says={say('Remove')}
              onPress={() =>
                void action.run(async () => {
                  await ask('DELETE', `/api/keys/${id}`, nothing)
                  await mine.refresh()
                })
              }
            />
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
