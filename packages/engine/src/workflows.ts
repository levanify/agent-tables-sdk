import { cell, nameOf } from './cells.ts'
import type { Change, RawEdit } from './change.ts'
import { type Base, fieldsOf, inOrder, type Table, type Workflow, type Written } from './model.ts'
import { dayOf, passesAll } from './query.ts'
import type { Json } from './tree.ts'
import { readable } from './values.ts'

export interface Due {
  readonly workflow: Workflow
  readonly records: readonly string[]
}
/** The workflows that a change sets off, each with the records it is about. */
export function due(before: Base, after: Base, { puts, via }: Pick<Change, 'puts' | 'via'>): readonly Due[] {
  const touched = new Map<string, Set<string>>()
  for (const { at } of puts) {
    const [top, table, part, record] = at.split('/')
    if (top !== 'tables' || part !== 'records' || table === undefined || record === undefined) continue
    const records = touched.get(table) ?? new Set()
    records.add(record)
    touched.set(table, records)
  }
  return inOrder(after.workflows).flatMap((workflow) => {
    const now = after.tables[workflow.table],
      was = before.tables[workflow.table]
    if (!workflow.on || now === undefined || (workflow.when === 'submitted' && via !== 'form')) return []
    const records = [...(touched.get(workflow.table) ?? [])].filter((id) => {
      const row = now.records[id],
        old = was?.records[id]
      if (row === undefined || !passesAll(after, now, row, workflow.filter)) return false
      if (workflow.when !== 'matches') return old === undefined
      return old === undefined || was === undefined || !passesAll(before, was, old, workflow.filter)
    })
    return records.length === 0 ? [] : [{ workflow, records }]
  })
}

function valueNow(base: Base, table: Table, record: string, written: Written): Json {
  if ('record' in written) return [record]
  if ('value' in written) return dayOf(written.value) ?? written.value
  const field = table.fields[written.from]
  if (field === undefined) return null
  const row = table.records[record]
  if (field.kind === 'link')
    return row === undefined ? null : ((cell(base, table, row, field) as Json | undefined) ?? null)
  return readable(base, table, record, field)
}
/** The edits a workflow makes, one for each step. */
export function editsOf(base: Base, { workflow, records }: Due): readonly RawEdit[] {
  const table = base.tables[workflow.table]
  if (table === undefined) return []
  return workflow.steps.flatMap((step): readonly RawEdit[] => {
    if (step.kind === 'send') return []
    const valuesFor = (record: string) =>
      Object.fromEntries(
        Object.entries(step.values).map(([field, written]) => [field, valueNow(base, table, record, written)]),
      )
    return step.kind === 'set'
      ? [
          {
            edit: 'setValues',
            table: table.id,
            records: records.map((id) => ({ id, values: valuesFor(id) })),
            newOptions: true,
          },
        ]
      : [
          {
            edit: 'addRecords',
            table: step.table,
            records: records.map((id) => ({ values: valuesFor(id) })),
            newOptions: true,
          },
        ]
  })
}
/** What a "send" step posts. */
export function messagesOf(base: Base, { workflow, records }: Due) {
  const table = base.tables[workflow.table]
  if (table === undefined) return []
  return workflow.steps.flatMap((step) =>
    step.kind !== 'send'
      ? []
      : records.map((id) => ({
          url: step.url,
          body: {
            workflow: workflow.name,
            table: table.name,
            record: {
              id,
              name: nameOf(base, table, id),
              values: Object.fromEntries(
                fieldsOf(table).map((field) => [field.name, readable(base, table, id, field)]),
              ),
            },
          },
        })),
  )
}
