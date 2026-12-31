import type { Promised } from './live.ts'
import type { Inbox as Service } from './services/inbox.ts'

/** Only while the edges move. */
export type Inbox = Promised<Service['Service']>
