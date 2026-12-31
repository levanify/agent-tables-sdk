/** Only while the edges move. */
import { isRefusal, type Refusal } from '@agent-tables/engine'
import type { ManagedRuntime } from 'effect'
import type { Files } from './files.ts'
import { type Promised, promised } from './live.ts'
import type { Kept } from './rules/files.ts'
import { ViewLinks as Service } from './services/view-links.ts'

export { linkSettings } from './services/view-links.ts'
export type ViewLinks = Omit<Promised<Service['Service']>, 'file'> & {
  readonly file: (
    token: string,
    pass: string,
    id: string,
  ) => Promise<(Kept & { readonly content: () => ReturnType<Files['content']> }) | Refusal>
}
export function oldLinks<I extends Service>(runtime: ManagedRuntime.ManagedRuntime<I, never>, files: Files): ViewLinks {
  const links = promised(runtime as unknown as ManagedRuntime.ManagedRuntime<Service, never>, Service, {})
  return {
    list: links.list,
    add: links.add,
    change: links.change,
    remove: links.remove,
    read: links.read,
    open: links.open,
    csv: links.csv,
    file: async (token, pass, id) => {
      const kept = await links.file(token, pass, id)
      return isRefusal(kept) ? kept : { ...kept, content: () => files.content(kept) }
    },
  }
}
