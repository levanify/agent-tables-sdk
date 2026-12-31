import type { Bucket } from '@agent-kit/database'
import { Layer } from 'effect'
import type { FileLimits } from '../rules/files.ts'
import { Bases } from './bases.ts'
import { Catalog } from './catalog.ts'
import { Changes } from './changes.ts'
import { Crowd } from './crowd.ts'
import { Files } from './files.ts'
import { OpenBases } from './open-bases.ts'
import { Trail } from './trail.ts'
import { Turns } from './turns.ts'

/** Bases with their files and people, on a database and on whoever knows the people. What else there is builds on it. */
export const coreLayer = (settings: {
  readonly bucket?: Bucket | undefined
  readonly limits?: FileLimits | undefined
}) =>
  Catalog.layer.pipe(
    Layer.provideMerge(Changes.layer),
    Layer.provideMerge(Bases.layer),
    Layer.provideMerge(Files.layer(settings)),
    Layer.provideMerge(Layer.mergeAll(Crowd.layer, Trail.layer, OpenBases.layer, Turns.layer)),
  )
