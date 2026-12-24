import { type Base, type Row, type Table, templatesOf, type View } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { useMayBuild } from '../../cells/base-now.ts'
import type { Act } from '../../cells/input.tsx'
import { MenuItem, PopupPress } from '../../controls/popup.tsx'
import { say } from '../../words/say.ts'
import { Duplicates } from '../dialogs/duplicates.tsx'
import { FindReplace } from '../dialogs/find-replace.tsx'
import { Templates } from '../dialogs/templates.tsx'
import { TemplateItems } from './add-from-template.tsx'

/** Work on all records of a view at once, and the templates of the table. */
export function RecordTools({
  act,
  base,
  table,
  view,
  rows,
  open,
}: {
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly rows: readonly Row[]
  readonly open: (record: string) => void
}): ReactNode {
  const [dialog, setDialog] = useState<'duplicates' | 'replace' | 'templates'>()
  const shut = () => setDialog(undefined),
    mayBuild = useMayBuild()
  return (
    <>
      <PopupPress icon="more" says={say('Records')}>
        {(close) => {
          const show = (next: typeof dialog) => () => {
            close()
            setDialog(next)
          }
          return (
            <div className="at-menu">
              <MenuItem icon="search" says={say('Find and replace')} onPress={show('replace')} />
              {table.source !== undefined ? null : (
                <>
                  <MenuItem icon="duplicate" says={say('Find duplicates')} onPress={show('duplicates')} />
                  {!mayBuild ? null : <MenuItem icon="settings" says={say('Templates')} onPress={show('templates')} />}
                  {templatesOf(table).length === 0 ? null : (
                    <span className="ao-quiet">{say('Add from a template')}</span>
                  )}
                  <TemplateItems act={act} base={base} table={table} view={view} open={open} close={close} />
                </>
              )}
            </div>
          )
        }}
      </PopupPress>
      {dialog === 'duplicates' ? (
        <Duplicates act={act} base={base} table={table} rows={rows} open={open} close={shut} />
      ) : null}
      {dialog === 'replace' ? <FindReplace act={act} base={base} table={table} rows={rows} close={shut} /> : null}
      {dialog === 'templates' ? <Templates act={act} base={base} table={table} close={shut} /> : null}
    </>
  )
}
