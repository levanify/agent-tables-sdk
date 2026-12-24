import type { Base, Table, View } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { useMayWrite } from '../../cells/base-now.ts'
import type { Act } from '../../cells/input.tsx'
import { Press } from '../../controls/press.tsx'
import { newId } from '../../host.ts'
import { say } from '../../words/say.ts'
import { startValues } from '../fields.ts'
import { dayText, today } from './days.ts'

/** Adds a record that starts today and, where records have an end, ends today. */
export function AddDated({
  act,
  base,
  table,
  view,
  mayEdit,
  open,
}: {
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly mayEdit: boolean
  readonly open: (record: string) => void
}): ReactNode {
  const mayWrite = useMayWrite(),
    dates = [table.fields[view.start ?? ''], table.fields[view.end ?? '']].filter(
      (field) => field?.kind === 'date' && mayWrite(table, field),
    )
  if (!mayEdit || table.source !== undefined || dates[0]?.id !== view.start) return null
  return (
    <Press
      icon="plus"
      says={say('Add a record')}
      onPress={() => {
        const id = `r_${newId()}`,
          values = {
            ...startValues(table, view, base, mayWrite),
            ...Object.fromEntries(
              dates.flatMap((field) => (field === undefined ? [] : [[field.id, dayText(today())]])),
            ),
          }
        if (act([{ edit: 'addRecords', table: table.id, records: [{ id, values }] }], 'Add a record')) open(id)
      }}
    />
  )
}
