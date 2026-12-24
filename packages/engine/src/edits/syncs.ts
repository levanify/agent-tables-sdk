import { isRefusal, refuse } from '../refusal.ts'
import { withoutMark } from '../synced.ts'
import { edit, tableIn, tableKey } from './edit.ts'

export const syncEdits = [
  edit(
    {
      name: 'stopSync',
      says: 'Cut a table off from the view or the CSV address that fills it. Its records and fields stay and can be changed from then on',
      example: { table: 'People' },
    },
    { table: tableKey },
    (puts, input) => {
      const table = tableIn(puts.base, input.table)
      if (isRefusal(table)) return table
      if (table.source === undefined) return refuse('no_change', `${table.name} is not filled from elsewhere`)
      puts.set(`tables/${table.id}/source`, null)
      for (const field of Object.values(table.fields))
        if (field.synced === true) puts.set(`tables/${table.id}/fields/${field.id}`, withoutMark(field))
      return undefined
    },
  ),
]
