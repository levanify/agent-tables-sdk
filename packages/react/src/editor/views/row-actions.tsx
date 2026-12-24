import type { Base, Row, Table } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { canDraft } from '../../cells/draft.tsx'
import type { Act } from '../../cells/input.tsx'
import { Press } from '../../controls/press.tsx'
import { say } from '../../words/say.ts'
import { Merge } from '../dialogs/merge.tsx'
import { SetField } from '../dialogs/set-field.tsx'
import { PrintRecords } from '../print/print-records.tsx'

/** What can be done with whole rows that are chosen. */
export function RowActions({
  act,
  base,
  table,
  rows,
  mayEdit,
}: {
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly rows: readonly Row[]
  readonly mayEdit: boolean
}): ReactNode {
  // The dialog keeps the records it was opened for.
  const [dialog, setDialog] = useState<{
    readonly does: 'set' | 'merge' | 'print'
    readonly records: readonly string[]
  }>()
  // Grouped by several choices, a record can be on the screen more than once.
  const records = [...new Set(rows.map(({ id }) => id))],
    mayAdd = mayEdit && table.source === undefined,
    close = () => setDialog(undefined)
  return (
    <>
      <Press icon="print" says={say('Print')} onPress={() => setDialog({ does: 'print', records })} />
      {!mayEdit || canDraft(table).length === 0 ? null : (
        <Press icon="settings" says={say('Set a field')} onPress={() => setDialog({ does: 'set', records })} />
      )}
      {!mayAdd || records.length > 1_000 ? null : (
        <Press
          icon="duplicate"
          says={say('Duplicate')}
          onPress={() =>
            act(
              [{ edit: 'duplicateRecords', table: table.id, records: records.map((id) => ({ id })) }],
              records.length === 1 ? 'Duplicate a record' : `Duplicate ${records.length} records`,
            )
          }
        />
      )}
      {!mayAdd || records.length < 2 || records.length > 100 ? null : (
        <Press icon="group" says={say('Merge')} onPress={() => setDialog({ does: 'merge', records })} />
      )}
      {dialog?.does === 'print' ? (
        <PrintRecords
          base={base}
          table={table}
          rows={dialog.records.flatMap((id) => table.records[id] ?? [])}
          close={close}
        />
      ) : null}
      {dialog?.does === 'set' ? (
        <SetField act={act} base={base} table={table} records={dialog.records} close={close} />
      ) : null}
      {dialog?.does === 'merge' ? (
        <Merge act={act} base={base} table={table} records={dialog.records} close={close} />
      ) : null}
    </>
  )
}
