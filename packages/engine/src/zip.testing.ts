import { Effect } from 'effect'
import { unzip, zipped } from './zip.ts'

export const writeZip = (files: Parameters<typeof zipped>[0]) => Effect.runPromise(zipped(files))
export const readZip = (...given: Parameters<typeof unzip>) => Effect.runPromise(unzip(...given))
