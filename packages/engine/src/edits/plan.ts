import { Schema } from 'effect'
import { baselinesOf, plannedIn } from '../baselines.ts'
import { nameOf } from '../cells.ts'
import { baselineId, name, pushes, recordsOf, type Table, type View } from '../model.ts'
import { type DateFields, dateFieldsOf, datesOf, pushed } from '../push.ts'
import { isRefusal, type Refusal, refuse } from '../refusal.ts'
import { list, text, whole } from '../schema.ts'
import { find, valueIn } from '../values.ts'
import { type Dates, reshaped } from '../workdays.ts'
import { edit, idFor, key, last, ownId, type Puts, tableIn, tableKey } from './edit.ts'
import { recordKey, writeValues } from './records.ts'

const mostBaselines = 10
const day = text(30)
const moveInput = Schema.Struct({
  id: recordKey,
  days: Schema.optional(whole(-10_000, 10_000)).annotate({
    description:
      'Moves both dates by this many days of the calendar. A view that skips weekends lands on a working day',
  }),
  start: Schema.optional(day).annotate({
    description: 'A new start such as 2026-01-31, instead of "days". The end stays if it is not given',
  }),
  end: Schema.optional(day),
})
/** The dates a record gets, or why it cannot have them. */
function movedTo(
  puts: Puts,
  table: Table,
  view: View,
  fields: DateFields,
  { id, days, start, end }: typeof moveInput.Type,
): Dates | Refusal {
  if (table.records[id] === undefined) return refuse('not_there', `There is no record ${id} in ${table.name}`)
  const now = datesOf(table, fields, id),
    called = nameOf(puts.base, table, id)
  if (days !== undefined) {
    if (start !== undefined || end !== undefined)
      return refuse('invalid', `Give ${called} either "days" or a "start" and "end", not both`)
    if (now.start === undefined && now.end === undefined)
      return refuse('invalid', `${called} has no dates, so it cannot move by days. Give it a "start"`)
    return reshaped(now, 'all', days * 1_440, view.workdays)
  }
  if (end !== undefined && fields.end === undefined) return refuse('invalid', `${view.name} has no field for an end`)
  const read = (input: string | undefined, field: DateFields['end']) =>
    input === undefined || field === undefined ? undefined : valueIn(puts.base, field, input)
  const from = read(start, fields.start),
    to = read(end, fields.end)
  if (isRefusal(from)) return from
  if (isRefusal(to)) return to
  const dates: Dates = {
    start: typeof from === 'string' ? from : now.start,
    end: typeof to === 'string' ? to : now.end,
  }
  const size = Math.min(dates.start?.length ?? 0, dates.end?.length ?? 0),
    isTurned = size > 0 && (dates.end ?? '').slice(0, size) < (dates.start ?? '').slice(0, size)
  return isTurned ? refuse('invalid', `${called} would end before it starts`) : dates
}

export const planEdits = [
  edit(
    {
      name: 'moveInTime',
      says: 'Move records in a gantt, timeline or calendar to other dates, and with "push" the records that wait for them, all in one step. Records that the view does not show move too when they wait for one that does',
      example: { table: 'Tasks', view: 'Plan', records: [{ id: 'r_1', days: 3 }], push: 'overlap' },
    },
    {
      table: tableKey,
      view: key.annotate({
        description: 'The view says which fields are the dates, what waits for what, and whether weekends count',
      }),
      records: list(moveInput, 5_000, 1),
      push: Schema.optional(Schema.Literals(pushes)).annotate({
        description:
          'What waits for a moved record: never stays. overlap moves as far as needed, so that none starts before the one it waits for ends. keep also keeps the time between them. The setting of the view if left out',
      }),
    },
    (puts, input, context) => {
      const table = tableIn(puts.base, input.table)
      if (isRefusal(table)) return table
      const view = find('view', table.views, input.view)
      if (isRefusal(view)) return view
      const fields = dateFieldsOf(table, view)
      if (isRefusal(fields)) return fields
      const after = table.fields[view.after ?? '']
      if (input.push !== undefined && input.push !== 'never' && after?.kind !== 'link')
        return refuse('invalid', `${view.name} does not say what waits for what. Set "after" with changeView first`)
      const moves = new Map<string, Dates>()
      for (const one of input.records) {
        if (moves.has(one.id)) return refuse('invalid', `${one.id} is there twice`)
        const dates = movedTo(puts, table, view, fields, one)
        if (isRefusal(dates)) return dates
        moves.set(one.id, dates)
      }
      const all = pushed(puts.base, table, view, moves, input.push ?? view.push ?? 'never')
      if (isRefusal(all)) return all
      for (const [id, { start, end }] of all) {
        const row = table.records[id]
        if (row === undefined) continue
        const values = {
          ...(start === undefined ? {} : { [fields.start.id]: start }),
          ...(end === undefined || fields.end === undefined ? {} : { [fields.end.id]: end }),
        }
        const no = writeValues(puts, table, row, values, undefined, context)
        if (no !== undefined) return no
      }
      return undefined
    },
  ),
  edit(
    {
      name: 'addBaseline',
      says: 'Remember the plan of a gantt as it is now: the first and last day of every record that has dates, under a name. Show it under the bars with changeView and "baseline". read_records of that view then says how many days each record slipped',
      example: { table: 'Tasks', view: 'Plan', name: 'As agreed in January' },
    },
    { id: ownId, table: tableKey, view: key, name },
    (puts, input, context) => {
      const table = tableIn(puts.base, input.table)
      if (isRefusal(table)) return table
      const view = find('view', table.views, input.view)
      if (isRefusal(view)) return view
      const plans = baselinesOf(table),
        { start, end } = view
      if (view.kind !== 'gantt' || start === undefined || table.fields[start] === undefined)
        return refuse('invalid', `${view.name} is not a gantt with dates, so it has no plan to remember`)
      if (plans.length >= mostBaselines)
        return refuse('too_large', `A table keeps at most ${mostBaselines} saved plans. Delete one first`)
      if (plans.some((one) => one.name.toLowerCase() === input.name.toLowerCase()))
        return refuse('invalid', `There already is a saved plan called "${input.name}"`)
      const id = idFor(input.id, baselineId, 'b_', table.baselines ?? {}, context)
      if (isRefusal(id)) return id
      const from = { start, ...(end === undefined ? {} : { end }) }
      const plan = {
        id,
        name: input.name,
        order: last(plans),
        at: context.now,
        ...from,
        days: Object.fromEntries(
          recordsOf(table).flatMap((row) => {
            const days = plannedIn(puts.base, table, from, row.id)
            return days === undefined ? [] : [[row.id, days]]
          }),
        ),
      }
      // A place can only be set in something that is there.
      if (table.baselines === undefined) puts.set(`tables/${table.id}/baselines`, { [id]: plan })
      else puts.set(`tables/${table.id}/baselines/${id}`, plan)
      return undefined
    },
  ),
  edit(
    {
      name: 'deleteBaseline',
      says: 'Delete a saved plan. The records and their dates stay',
      example: { table: 'Tasks', baseline: 'As agreed in January' },
    },
    { table: tableKey, baseline: key },
    (puts, input) => {
      const table = tableIn(puts.base, input.table)
      if (isRefusal(table)) return table
      const plan = find('saved plan', table.baselines ?? {}, input.baseline)
      if (isRefusal(plan)) return plan
      puts.set(`tables/${table.id}/baselines/${plan.id}`, null)
      return undefined
    },
  ),
]
