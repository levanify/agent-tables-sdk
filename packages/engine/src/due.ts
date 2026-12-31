/** Which workflows a change sets off. */
import { cell } from './cells.ts'
import { type Base, inOrder, isWorkedOut, type Row, type Workflow } from './model.ts'
import { passesAll } from './query.ts'
import { touchedBy } from './report.ts'
import { type Json, type Put, same } from './tree.ts'

export interface Due {
  readonly workflow: Workflow
  /** The records that set it off. None for a schedule or a webhook. */
  readonly records: readonly string[]
  /** What came along: the JSON of a webhook, or a comment. */
  readonly data?: Json | undefined
}

/** Whether somebody changed one of these fields, or any if there are none. A field that was set up anew is not a change. */
function isChanged(before: Base, after: Base, table: string, id: string, fields: readonly string[] = []): boolean {
  const was = before.tables[table],
    is = after.tables[table],
    [old, row] = [was?.records[id], is?.records[id]]
  if (was === undefined || is === undefined || old === undefined || row === undefined) return false
  return Object.values(is.fields).some((field) => {
    const then = was.fields[field.id]
    if (then?.kind !== field.kind || (then.kind === 'date' && field.kind === 'date' && then.time !== field.time))
      return false
    if (fields.length === 0 ? isWorkedOut(field) : !fields.includes(field.id)) return false
    return !same(cell(before, was, old, then), cell(after, is, row, field))
  })
}
/** The workflows that a change sets off, each with the records it is about. */
export function due(
  before: Base,
  after: Base,
  { puts, via }: { readonly puts: readonly Put[]; readonly via: string },
): readonly Due[] {
  const waiting = inOrder(after.workflows).filter(
    ({ on, when }) => on && when !== 'schedule' && when !== 'webhook' && when !== 'pressed',
  )
  // What a sync brings sets off nothing, so that two bases that fill each other cannot go on for ever.
  if (waiting.length === 0 || via === 'sync') return []
  const touched = touchedBy(before, after, puts)
  const comments = puts.flatMap(({ at, before }) => {
    const [top, id = '', part] = at.split('/')
    return top === 'comments' && part === undefined && before === null ? (after.comments[id] ?? []) : []
  })
  return waiting.flatMap((workflow): readonly Due[] => {
    const now = after.tables[workflow.table],
      was = before.tables[workflow.table]
    if (now === undefined || (workflow.when === 'submitted' && via !== 'form')) return []
    const fits = (row: Row | undefined) => row !== undefined && passesAll(after, now, row, workflow.filter)
    if (workflow.when === 'commented')
      return comments
        .filter(({ table, record }) => table === now.id && fits(now.records[record]))
        .map(({ record, text, byName }) => ({ workflow, records: [record], data: { text, by: byName } }))
    const records = [...(touched.get(workflow.table) ?? [])].filter((id) => {
      const old = was?.records[id]
      if (!fits(now.records[id])) return false
      if (workflow.when === 'changed') return isChanged(before, after, now.id, id, workflow.fields)
      if (workflow.when !== 'matches') return old === undefined
      return old === undefined || was === undefined || !passesAll(before, was, old, workflow.filter)
    })
    return records.length === 0 ? [] : [{ workflow, records }]
  })
}
