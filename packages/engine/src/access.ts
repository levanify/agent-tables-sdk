import { type Access, type Base, type Field, isWorkedOut, type Table } from './model.ts'
import { atLeast, type Role } from './refusal.ts'
import { type Json, same } from './tree.ts'

/** Whether a rule keeps this role out. */
export const binds = (lowest: Role | undefined, role: Role): boolean => lowest !== undefined && !atLeast(role, lowest)

/** Whether somebody with this role may not see or change everything. They then change records, and not how the base is built. */
export const isLimited = (base: Base, role: Role): boolean =>
  role !== 'owner' &&
  Object.values(base.tables).some(
    ({ access }) =>
      access !== undefined &&
      (binds(access.see, role) ||
        binds(access.records?.below, role) ||
        Object.values(access.fields ?? {}).some(({ see, change }) => binds(see, role) || binds(change, role))),
  )
/** Whether the rules let this role change a field. A link is one thing with two ends, so a rule on either counts. */
export const mayChange = (base: Base, table: Table, field: Field, role: Role): boolean =>
  !binds(table.access?.fields?.[field.id]?.change, role) &&
  !(field.kind === 'link' && binds(base.tables[field.table]?.access?.fields?.[field.mirror]?.change, role))
/** Whether somebody with this role can write in the cells of a field. */
export const canWrite = (base: Base, table: Table, field: Field, role: Role): boolean =>
  atLeast(role, 'editor') && !isWorkedOut(field) && mayChange(base, table, field, role)

/**
 * Whether two states of a base have the same rules for everything that is in both. Only an owner may change
 * them, also by undoing or by going back to an earlier version.
 */
export function sameRules(before: Base, after: Base): boolean {
  return Object.values(before.tables).every((was) => {
    const is = after.tables[was.id]
    if (is === undefined || is.access === was.access) return true
    const inBoth = (id: string) => was.fields[id] !== undefined && is.fields[id] !== undefined
    const plain = ({ see, records, fields = {} }: Access = {}) => ({
      see: see ?? null,
      records:
        records === undefined
          ? null
          : { below: records.below, by: records.by.filter((one) => one === 'maker' || inBoth(one)).toSorted() },
      fields: Object.fromEntries(Object.entries(fields).filter(([id]) => inBoth(id))),
    })
    return same(plain(was.access) as unknown as Json, plain(is.access) as unknown as Json)
  })
}
