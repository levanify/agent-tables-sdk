import type { Bucket } from '@agent-kit/database'
import { Layer, References } from 'effect'
import type { FileLimits } from '../rules/files.ts'
import type { MapTiles } from '../rules/maps.ts'
import { AiFields } from './ai.ts'
import { coreLayer } from './core.ts'
import { Forms } from './forms.ts'
import { Going } from './going.ts'
import { Inbox } from './inbox.ts'
import { Rooms } from './live.ts'
import type { Mail } from './mail.ts'
import { Syncs } from './syncs.ts'
import { ViewLinks } from './view-links.ts'
import { workLayer } from './work.ts'

export interface Parts {
  /** The address people open. */
  readonly origin: string
  readonly secret: string
  readonly checkEvery?: number | undefined
  readonly sendTo: readonly string[]
  readonly mail?: Mail | undefined
  readonly bucket?: Bucket | undefined
  readonly fileLimits?: FileLimits | undefined
  readonly maps?: MapTiles | undefined
  readonly ai: Parameters<typeof AiFields.layer>[0]
}
/**
 * All services, from the last to the first. Listeners hear of a change in the order in which the services start, so
 * the inbox comes before the workflows: what sets one off is told before what it does. Whatever works beside the
 * requests stops first, and `Going` waits for what is still on its way.
 */
export const allOfTables = ({ origin, secret, checkEvery, sendTo, mail, bucket, fileLimits, maps, ai }: Parts) =>
  AiFields.layer(ai).pipe(
    Layer.provideMerge(Rooms.layer({ checkEvery })),
    Layer.provideMerge(Syncs.layer),
    Layer.provideMerge(ViewLinks.layer({ key: secret, origin, maps })),
    Layer.provideMerge(Forms.layer),
    Layer.provideMerge(workLayer({ sendTo, mail })),
    Layer.provideMerge(Inbox.layer({ origin, mail })),
    Layer.provideMerge(coreLayer({ bucket, limits: fileLimits })),
    Layer.provideMerge(Going.layer),
    Layer.provideMerge(Layer.succeed(References.LogToStderr, true)),
  )
