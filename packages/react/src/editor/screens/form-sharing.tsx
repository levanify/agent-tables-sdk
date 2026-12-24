import { embedCode, type Form } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { Dialog } from '../../controls/dialog.tsx'
import { Press } from '../../controls/press.tsx'
import type { BaseHost } from '../../host.ts'
import { messageOf, Resource, useResource } from '../../resource.ts'
import { say } from '../../words/say.ts'

export function CopyPress({ text }: { readonly text: string }): ReactNode {
  const [copied, setCopied] = useState(false)
  return (
    <Press
      look="plain"
      says={copied ? say('Copied') : say('Copy')}
      onPress={() =>
        void navigator.clipboard.writeText(text).then(
          () => setCopied(true),
          () => undefined,
        )
      }
    />
  )
}

/** What to paste into another site to show the form there. */
export function EmbedPress({ address, name }: { readonly address: string; readonly name: string }): ReactNode {
  const [isOpen, setOpen] = useState(false)
  const code = embedCode(address, name)
  return (
    <>
      <Press look="plain" says={say('Show it on another site…')} onPress={() => setOpen(true)} />
      {isOpen ? (
        <Dialog title={say('Show this form on another site')} close={() => setOpen(false)}>
          <p className="ao-quiet">
            {say(
              'Paste this where the form should stand. The frame grows with the form. Without the script it stays 600 pixels high.',
            )}
          </p>
          <textarea
            className="ao-input at-embed-code"
            readOnly
            rows={10}
            aria-label={say('Code for the other site')}
            value={code}
            onFocus={(event) => event.currentTarget.select()}
          />
          <div>
            <CopyPress text={code} />
          </div>
        </Dialog>
      ) : null}
    </>
  )
}

/** Sets, changes or takes away the password of a form. It is kept on the server and never comes back. */
export function FormPassword({
  form,
  load,
  save,
}: {
  readonly form: Form
  readonly load: NonNullable<BaseHost['formPasswords']>
  readonly save: NonNullable<BaseHost['setFormPassword']>
}): ReactNode {
  const [all] = useState(() => new Resource(load)),
    { value: locked, error } = useResource(all),
    [isTyping, setTyping] = useState(false),
    [password, setPassword] = useState(''),
    [problem, setProblem] = useState<string>()
  const has = locked?.includes(form.id) === true
  const set = async (next: string | null) => {
    try {
      await save(form.id, next)
      setProblem(undefined)
      setTyping(false)
      setPassword('')
      await all.refresh()
    } catch (wrong) {
      setProblem(messageOf(wrong))
    }
  }
  return (
    <div className="ao-field" role="group" aria-label={say('Password')}>
      {say('Password')}
      {isTyping ? (
        <form
          className="ao-row"
          onSubmit={(event) => {
            event.preventDefault()
            void set(password)
          }}
        >
          <input
            className="ao-input at-grow"
            aria-label={say('New password for the form')}
            autoComplete="off"
            maxLength={200}
            ref={startHere}
            value={password}
            onChange={(event) => setPassword(event.currentTarget.value)}
          />
          <button type="submit" className="ao-press" data-look="main" disabled={password.length < 6}>
            {say('Save')}
          </button>
          <Press says={say('Cancel')} onPress={() => setTyping(false)} />
        </form>
      ) : (
        <span className="ao-row">
          <Press
            look="plain"
            says={has ? say('Change the password') : say('Ask for a password')}
            off={locked === undefined}
            onPress={() => setTyping(true)}
          />
          {has ? <Press says={say('Take it away')} onPress={() => void set(null)} /> : null}
        </span>
      )}
      <span className="ao-quiet" role="status">
        {isTyping
          ? say('At least 6 characters. Note it down now: nobody can read it again.')
          : has
            ? say('People need the password before they see a question.')
            : ''}
      </span>
      {(problem ?? error) === undefined ? null : (
        <span className="ao-wrong" role="alert">
          {problem ?? error}
        </span>
      )}
    </div>
  )
}
const startHere = (input: HTMLInputElement | null): void => input?.focus()
