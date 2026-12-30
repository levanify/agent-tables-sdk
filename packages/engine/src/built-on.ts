import { type Base, type Field, isWorkedOut, type Value } from './model.ts'
import { isRefusal } from './refusal.ts'
import { type Put, same } from './tree.ts'
import { valueIn } from './values.ts'

const optionsOf = (field: Field | undefined): readonly string[] =>
  field?.kind === 'choice' || field?.kind === 'choices' ? field.options.map(({ id }) => id) : []
/** Whether a field that goes back to what it was would lose this value. */
function loses(base: Base, now: Field | undefined, then: Field | undefined, value: Value): boolean {
  if (then === undefined) return true
  if (now?.kind !== then.kind) {
    const read = isWorkedOut(then) ? undefined : valueIn(base, then, value as string)
    return read === undefined || isRefusal(read) || !same(read, value)
  }
  const kept = optionsOf(then)
  return optionsOf(now).some((id) => !kept.includes(id) && (Array.isArray(value) ? value.includes(id) : value === id))
}
/** Whether these steps back would take a field, an option or a kind away under values that were written since. */
export function builtOn(now: Base, then: Base, back: readonly Put[]): boolean {
  return back.some(({ at }) => {
    const [top, tableId = '', part, fieldId = '', inside] = at.split('/'),
      table = then.tables[tableId]
    if (top !== 'tables' || part !== 'fields' || inside !== undefined || table === undefined) return false
    const [was, is] = [now, then].map((base) => base.tables[tableId]?.fields[fieldId])
    // Nobody can have written in a field that is not there now. It comes back with what was in it.
    if (was === undefined) return false
    return Object.values(table.records).some(({ values }) => {
      const value = values[fieldId]
      return value !== undefined && loses(then, was, is, value)
    })
  })
}
