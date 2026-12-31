import { Database as DatabaseLayer } from '@agent-kit/database/effect'
import { type Settings, tablesOn } from './effect.ts'

export { type Bucket, bucketFrom } from '@agent-kit/database'
export { type ClaudeSettings, claude, usualModel } from './claude.ts'
export type { Settings, TablesApp } from './effect.ts'
export type { Ai, Answer, Ask } from './rules/asks.ts'
export { mayBeFramed } from './rules/framing.ts'
export { type MapTiles, pagePolicy, readMaps } from './rules/maps.ts'
export { type Mail, smtpMail } from './services/mail.ts'
export { openStore, type StoreSettings } from './store.ts'

/** What `@agent-access/client` has to know about Agent Tables. */
export const peopleOf = (origin: string) =>
  ({
    ...{ project: 'tables', origin: new URL(origin).origin, resource: new URL('/mcp', origin).href },
    scopes: ['read', 'write', 'publish'],
  }) as const
export const createTables = (settings: Settings) => tablesOn(DatabaseLayer.layerFrom(settings.database), settings)
