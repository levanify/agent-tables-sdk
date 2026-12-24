import { Press } from '@agent-whiteboard/react'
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
    <Dialog title="Agents" close={close}>
      <p>An agent with a key can open the same boards as you. It cannot share or delete them.</p>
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
            Name of the agent
            <input name="name" className="ao-input" required maxLength={120} placeholder="Claude" />
          </label>
          <label className="ao-tick">
            <input name="edits" type="checkbox" defaultChecked />
            May change boards
          </label>
          <button type="submit" className="ao-press" data-look="main" disabled={action.busy}>
            Create key
          </button>
        </Form>
      ) : (
        <div className="aw-form">
          <p>
            <b>Copy this now. The key is not shown again.</b>
          </p>
          <CopyField label="Key" value={key} />
          <CopyField
            label="Claude Code"
            value={`claude mcp add --transport http agent-whiteboard ${address} --header "Authorization: Bearer ${key}"`}
          />
          <CopyField label="Address for other agents" value={address} />
          <Press says="Done" look="plain" onPress={() => setKey(undefined)} />
        </div>
      )}
      <Wrong error={action.error ?? error} />
      <ul className="aw-boards">
        {value?.keys.map(({ id, name, edits, used }) => (
          <li key={id}>
            <span>
              <b>{name}</b>
              <span>
                {edits ? 'May change boards' : 'Reads only'} · {used === null ? 'Never used' : `Used ${when(used)}`}
              </span>
            </span>
            <Press
              says="Remove"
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
