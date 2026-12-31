import { type Base, fieldsIn, findRecords, isRefusal, type Refusal, writeCsv } from '@agent-tables/engine'

export function csvOf(base: Base, table: string, view: string | undefined): string | Refusal {
  const found = findRecords(base, { table, view })
  if (isRefusal(found)) return found
  const fields = fieldsIn(found.table, found.view ?? {}).filter(({ id }) => found.view?.hidden.includes(id) !== true)
  return writeCsv(base, found.table, found.rows, fields)
}
