import {
  type Base,
  fieldsIn,
  fileOfBase,
  nameField,
  type Row,
  type Table,
  type View,
  writeBaseExcel,
  writeCsv,
  writeExcel,
} from '@agent-tables/engine'
import { type ReactNode, use, useState } from 'react'
import { MayNow } from '../../cells/base-now.ts'
import type { Act } from '../../cells/input.tsx'
import { MenuItem, PopupPress } from '../../controls/popup.tsx'
import { Press } from '../../controls/press.tsx'
import type { BaseHost } from '../../host.ts'
import { attempt } from '../../resource.ts'
import { say } from '../../words/say.ts'
import { PrintView } from '../print/print-view.tsx'
import { saveFile } from '../save-file.ts'
import type { Look } from '../views/look.ts'
import { ImportDialog } from './import-dialog.tsx'

const excelType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
/** Files out of a view, a table or the whole base, and rows of a file into the table. */
export function ExchangeMenu({
  host,
  act,
  base,
  title,
  table,
  view,
  rows,
  look,
  mayEdit,
}: {
  readonly host: BaseHost
  readonly act: Act
  readonly base: Base
  readonly title: string
  readonly table: Table
  readonly view: View
  readonly rows: readonly Row[]
  readonly look: Look
  readonly mayEdit: boolean
}): ReactNode {
  const [isImporting, setImporting] = useState(false),
    [isPrinting, setPrinting] = useState(false),
    // A file of all that they see could be taken for the whole base.
    { limited } = use(MayNow)
  const fields = fieldsIn(table, view).filter((field) => field === nameField(table) || !view.hidden.includes(field.id))
  const saved = (name: string, bytes: Promise<Uint8Array<ArrayBuffer>>) =>
    attempt(
      () => bytes,
      (file) => saveFile(name, excelType, file),
      () => host.say(say('The file could not be made')),
    )
  return (
    <>
      <PopupPress icon="download" says={say('Export')}>
        {(close) => {
          const item = (does: () => void) => () => {
            close()
            does()
          }
          return (
            <div className="at-menu">
              <MenuItem icon="print" says={say('Print or save as PDF')} onPress={item(() => setPrinting(true))} />
              <MenuItem
                icon="table"
                says={say('This view as CSV')}
                onPress={item(() => saveFile(`${table.name}.csv`, 'text/csv', writeCsv(base, table, rows, fields)))}
              />
              <MenuItem
                icon="table"
                says={say('This view as Excel')}
                onPress={item(() => saved(`${table.name}.xlsx`, writeExcel(base, [{ table, rows, fields }])))}
              />
              {limited ? null : (
                <>
                  <MenuItem
                    icon="duplicate"
                    says={say('All tables as Excel')}
                    onPress={item(() => saved(`${title}.xlsx`, writeBaseExcel(base)))}
                  />
                  <MenuItem
                    icon="file"
                    says={say('The whole base as a file')}
                    onPress={item(() =>
                      saveFile(`${title}.json`, 'application/json', JSON.stringify(fileOfBase(title, base))),
                    )}
                  />
                  <span className="ao-quiet">{say('The base file has no comments and no names of people.')}</span>
                </>
              )}
            </div>
          )
        }}
      </PopupPress>
      {!mayEdit || table.source !== undefined ? null : (
        <Press icon="upload" says={say('Import')} onPress={() => setImporting(true)} />
      )}
      {!isPrinting ? null : (
        <PrintView
          host={host}
          base={base}
          table={table}
          view={view}
          rows={rows}
          look={look}
          close={() => setPrinting(false)}
        />
      )}
      {isImporting ? <ImportDialog act={act} base={base} table={table} close={() => setImporting(false)} /> : null}
    </>
  )
}
