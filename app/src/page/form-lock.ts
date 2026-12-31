import type { Update } from '@agent-tables/react/beside'
import type { Opened } from './form-place.tsx'

/** A form that may ask for a password first. */
export interface Model {
  /** Undefined until the password was right once. */
  readonly opened: Opened | undefined
  /** What shows the server that the password was right. Empty without one. */
  readonly pass: string
  readonly isLocked: boolean
}
export type Message =
  | { readonly is: 'unlocked'; readonly pass: string; readonly opened: Opened }
  /** A pass lasts only so long. Then the password is asked again and the answers stay. */
  | { readonly is: 'pass ended' }
export const startWith = (opened: Opened | undefined): Model => ({ opened, pass: '', isLocked: opened === undefined })
export const update: Update<Model, Message> = (model, message) => {
  switch (message.is) {
    case 'unlocked':
      // The form that somebody fills in already stays, so that nothing moves under their hands.
      return [{ opened: model.opened ?? message.opened, pass: message.pass, isLocked: false }, []]
    case 'pass ended':
      return [{ ...model, isLocked: true }, []]
  }
}
