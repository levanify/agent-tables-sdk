/** Only while the edges move. */
import type { Promised } from './live.ts'
import type { Syncs as Service } from './services/syncs.ts'

export type Syncs = Promised<Service['Service']>
