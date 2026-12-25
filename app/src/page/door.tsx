import { say } from '@agent-tables/react'
import type { ReactNode } from 'react'
import { LanguageChoice } from './language.tsx'

/** Signing in happens on another page, which comes back to this base. */
export const signInAt = (): string => `/access/signin?return=${encodeURIComponent(`/${location.hash}`)}`
/** Not left by itself, because whoever has just signed out would be in again at once. */
export const Door = (): ReactNode => (
  <main className="ao aw-door">
    <h1>Agent Tables</h1>
    <p>{say('Sign in to your bases.')}</p>
    <a className="ao-press" data-look="main" href={signInAt()}>
      {say('Sign in')}
    </a>
    <LanguageChoice />
  </main>
)
