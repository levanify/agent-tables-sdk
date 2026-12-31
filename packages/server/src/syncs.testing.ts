import type { RawEdit } from '@agent-tables/engine'
import { stored } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import { type Said, type Server, said } from './share-setup.testing.ts'

/** Ann's base for reports, with a table that is filled from the big deals. */
export const report = async (server: Server, settings: object = {}) => {
  const base = await server.make('Reports')
  const { table } = await server.ok('POST', `/api/bases/${base}/syncs`, {
    name: 'Deals',
    view: { base: server.sales, table: 'People', view: 'Big deals' },
    ...settings,
  })
  return { base, table: String(table) }
}
export const status = async (server: Server, base: string) =>
  (stored(Schema.Array(said))((await server.ok('GET', `/api/bases/${base}/syncs`)).syncs)[0] ?? {}) as Partial<Said>
export const deal = (record: string, amount: number): RawEdit => ({
  edit: 'setValues',
  table: 'People',
  records: [{ id: record, values: { Deal: amount } }],
})
