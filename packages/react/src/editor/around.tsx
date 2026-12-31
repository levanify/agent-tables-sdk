import { RegistryProvider } from '@effect/atom-react'
import type { ReactNode } from 'react'
import { BaseNow, MayNow } from '../cells/base-now.ts'
import { FilesFrom } from '../cells/files.tsx'
import { type BaseHost, useBase } from '../host.ts'
import { editorNow, type Opened, startWith } from './state.ts'

const numbers = new WeakMap<BaseHost, number>()
let count = 0
/** Another host is another base, and starts anew. */
function numberOf(host: BaseHost): number {
  const number = numbers.get(host) ?? ++count
  numbers.set(host, number)
  return number
}
/** What everything that shows a base finds around it: the base, its files, and what is open. */
export function Around({
  host,
  start,
  children,
}: {
  readonly host: BaseHost
  /** A record to open at once. */
  readonly start?: Opened | undefined
  readonly children: ReactNode
}): ReactNode {
  const now = useBase(host)
  return (
    <RegistryProvider key={numberOf(host)} initialValues={[[editorNow, startWith(start)]]}>
      <BaseNow value={now.base}>
        <MayNow value={now}>
          <FilesFrom value={host.files}>{children}</FilesFrom>
        </MayNow>
      </BaseNow>
    </RegistryProvider>
  )
}
