import { say } from '@agent-tables/react'
import { type ReactNode, useState } from 'react'
import { LanguageChoice } from './language.tsx'
import { Form, useAction, Wrong } from './parts.tsx'
import { ask, nothing } from './server.ts'

export function SignIn({
  isNew,
  invite,
  done,
}: {
  readonly isNew: boolean
  readonly invite: string | null
  readonly done: () => void
}): ReactNode {
  const [isJoining, join] = useState(invite !== null)
  const creates = isNew || (invite !== null && isJoining)
  const { busy, error, run } = useAction()
  return (
    <main className="ao aw-door">
      <h1>Agent Tables</h1>
      <p>
        {isNew
          ? say('Create the first account. It is yours, on this server.')
          : creates
            ? say('You are invited. Create your account.')
            : say('Sign in to your bases.')}
      </p>
      <Form
        onSend={(fields) =>
          void run(async () => {
            const { name, email, password } = Object.fromEntries(fields)
            await (creates
              ? ask('POST', '/api/sign-up', nothing, { name, email, password, ...(invite === null ? {} : { invite }) })
              : ask('POST', '/api/sign-in', nothing, { email, password }))
            done()
          })
        }
      >
        {creates ? (
          <label className="ao-field">
            {say('Name')}
            <input name="name" className="ao-input" required maxLength={120} autoComplete="name" />
          </label>
        ) : null}
        <label className="ao-field">
          {say('Email')}
          <input name="email" type="email" className="ao-input" required autoComplete="email" />
        </label>
        <label className="ao-field">
          {creates ? say('Password, at least 10 characters') : say('Password')}
          <input
            name="password"
            type="password"
            className="ao-input"
            required
            minLength={creates ? 10 : 1}
            autoComplete={creates ? 'new-password' : 'current-password'}
          />
        </label>
        <Wrong error={error} />
        <button type="submit" className="ao-press" data-look="main" disabled={busy}>
          {creates ? say('Create account') : say('Sign in')}
        </button>
      </Form>
      {invite !== null && !isNew ? (
        <button type="button" className="ao-press" onClick={() => join(!isJoining)}>
          {isJoining ? say('I have an account') : say('I need an account')}
        </button>
      ) : null}
      <LanguageChoice />
    </main>
  )
}
