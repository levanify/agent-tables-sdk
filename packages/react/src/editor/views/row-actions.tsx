import type { Base, Row, Table } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { canDraft } from '../../cells/draft.tsx'
import type { Act } from '../../cells/input.tsx'
import { Press } from '../../controls/press.tsx'
import { Merge } from '../dialogs/merge.tsx'
import { SetField } from '../dialogs/set-field.tsx'

/** What can be done with whole rows that are chosen. */
export function RowActions({
  act,
  base,
  table,
  rows,
}: {
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly rows: readonly Row[]
}): ReactNode {
  // The dialog keeps the records it was opened for.
  const [dialog, setDialog] = useState<{ readonly does: 'set' | 'merge'; readonly records: readonly string[] }>()
  // Grouped by several choices, a record can be on the screen more than once.
  const records = [...new Set(rows.map(({ id }) => id))],
    close = () => setDialog(undefined)
  return (
    <>
      {canDraft(table).length === 0 ? null : (
        <Press icon="settings" says="Set a field" onPress={() => setDialog({ does: 'set', records })} />
      )}
      {records.length > 1_000 || table.source !== undefined ? null : (
        <Press
          icon="duplicate"
          says="Duplicate"
          onPress={() =>
            act(
              [{ edit: 'duplicateRecords', table: table.id, records: records.map((id) => ({ id })) }],
              records.length === 1 ? 'Duplicate a record' : `Duplicate ${records.length} records`,
            )
          }
        />
      )}
      {records.length < 2 || records.length > 100 || table.source !== undefined ? null : (
        <Press icon="group" says="Merge" onPress={() => setDialog({ does: 'merge', records })} />
      )}
      {dialog?.does === 'set' ? (
        <SetField act={act} base={base} table={table} records={dialog.records} close={close} />
      ) : null}
      {dialog?.does === 'merge' ? (
        <Merge act={act} base={base} table={table} records={dialog.records} close={close} />
      ) : null}
    </>
  )
}
