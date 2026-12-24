import { linked, nameOf } from './cells.ts'
import { isAsked, isSection } from './forms.ts'
import { type Base, type Form, type Row, recordsOf, type Table } from './model.ts'
import { passesAll, wordsIn } from './query.ts'
import { type Refusal, refuse } from './refusal.ts'

const mostFound = 20
/** Records that a link question offers, by name and nothing else. */
export interface Found {
  readonly records: readonly { readonly id: string; readonly name: string }[]
  /** Whether more were found than are here. */
  readonly more: boolean
}
/** Where a link question goes, and which records it offers. Undefined if the form asks no such question. */
function offerOf(base: Base, form: Form, fieldId: string) {
  const field = base.tables[form.table]?.fields[fieldId],
    question = form.questions.find((item) => !isSection(item) && item.field === fieldId)
  if (field?.kind !== 'link' || question === undefined || isSection(question) || !isAsked(field, question))
    return undefined
  const target: Table | undefined = base.tables[field.table],
    back = target?.fields[field.mirror]
  if (target === undefined) return undefined
  const isFree = (row: Row) => back?.kind !== 'link' || back.single !== true || linked(base, back, row).length === 0
  // What the picker offers people inside, without those that can take no further link.
  return { target, offers: (row: Row) => passesAll(base, target, row, field.filter) && isFree(row) }
}
export function findOffered(base: Base, form: Form, field: string, search: string): Found | Refusal {
  const offer = offerOf(base, form, field),
    words = wordsIn(search),
    records: { id: string; name: string }[] = []
  if (offer === undefined) return refuse('not_there', 'This form does not ask for that')
  for (const row of recordsOf(offer.target)) {
    const name = nameOf(base, offer.target, row.id)
    if (!name.toLowerCase().includes(words) || !offer.offers(row)) continue
    if (records.length === mostFound) return { records, more: true }
    records.push({ id: row.id, name })
  }
  return { records, more: false }
}
/** Whether a link question offers all of these. It is false alike for a record that is not there and one that is not shown. */
export function areOffered(base: Base, form: Form, field: string, ids: readonly string[]): boolean {
  const offer = offerOf(base, form, field)
  return ids.every((id) => {
    const row = offer?.target.records[id]
    return offer !== undefined && row !== undefined && offer.offers(row)
  })
}
