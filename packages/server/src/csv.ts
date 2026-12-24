import { type Base, findRecords, isRefusal, type Refusal, writeCsv } from '@agent-tables/engine'

export function csvOf(base: Base, table: string, view: string | undefined): string | Refusal {
  const found = findRecords(base, { table, view })
  return isRefusal(found) ? found : writeCsv(base, found.table, found.rows)
}
