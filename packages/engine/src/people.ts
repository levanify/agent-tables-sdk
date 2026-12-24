import type { Base, KnownPerson } from './model.ts'
import type { Put } from './tree.ts'

const known = (base: Base, id: string): KnownPerson | undefined =>
  base.people !== undefined && Object.hasOwn(base.people, id) ? base.people[id] : undefined

const lists = new WeakMap<object, readonly KnownPerson[]>()
/** Who can be picked: everybody who has this base now, by name. */
export function peopleHere({ people = {} }: Base): readonly KnownPerson[] {
  let list = lists.get(people)
  if (list === undefined) {
    list = Object.values(people)
      .filter(({ gone }) => gone !== true)
      .sort((a, b) => a.name.localeCompare(b.name, 'en') || (a.id < b.id ? -1 : 1))
    lists.set(people, list)
  }
  return list
}
/** What somebody is called, also after they have left. */
export const personName = (base: Base, id: string): string => known(base, id)?.name ?? 'Unknown person'

/** Who a record notes as its maker. A person is kept by ID, and an agent, form or workflow by its own name. */
export const authorOf = (base: Base, { by, byName }: { readonly by: string; readonly byName: string }): string =>
  known(base, by)?.name === byName ? by : byName
/** What a new record keeps about its maker. An agent makes it for a person, who then counts as the maker too. */
export const makerOf = (
  base: Base,
  context: { readonly by: string; readonly byName: string },
): { readonly by: string; readonly maker?: string } => {
  const by = authorOf(base, context)
  return by === context.by || known(base, context.by) === undefined ? { by } : { by, maker: context.by }
}
/** Records from before people were kept by ID have the name itself. */
export const authorName = (base: Base, by: string): string => known(base, by)?.name ?? by

/** Whether a change names somebody that this copy of the base has not heard of. */
export function hasStranger(base: Base, puts: readonly Put[]): boolean {
  const isStranger = (id: unknown) => typeof id === 'string' && known(base, id) === undefined
  return puts.some(({ at, after }) => {
    const [top, tableId, part, , values, fieldId] = at.split('/')
    if (top !== 'tables' || tableId === undefined || part !== 'records' || after === null) return false
    const fields = base.tables[tableId]?.fields ?? {}
    const cells: Readonly<Record<string, unknown>> =
      values === undefined
        ? ((after as { readonly values?: Readonly<Record<string, unknown>> }).values ?? {})
        : values === 'values' && fieldId !== undefined
          ? { [fieldId]: after }
          : {}
    return Object.entries(cells).some(
      ([id, ids]) => fields[id]?.kind === 'person' && Array.isArray(ids) && ids.some(isStranger),
    )
  })
}
