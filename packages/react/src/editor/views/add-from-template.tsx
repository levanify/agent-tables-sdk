import { type Base, type Json, type Table, templatesOf, type View } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { useMayWrite } from '../../cells/base-now.ts'
import type { Act } from '../../cells/input.tsx'
import { MenuItem, PopupPress } from '../../controls/popup.tsx'
import { newId } from '../../host.ts'
import { say } from '../../words/say.ts'
import { startValues } from '../fields.ts'

/** One menu item for each template. The new record also gets what it needs to show in this view. */
export function TemplateItems({
  act,
  base,
  table,
  view,
  values = {},
  open,
  close,
}: {
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly values?: Readonly<Record<string, Json>>
  readonly open: (record: string) => void
  readonly close: () => void
}): ReactNode {
  const mayWrite = useMayWrite()
  return templatesOf(table).map((template) => (
    <MenuItem
      key={template.id}
      icon="plus"
      says={template.name}
      onPress={() => {
        close()
        const id = `r_${newId()}`,
          edit = {
            edit: 'addFromTemplate',
            table: table.id,
            template: template.id,
            id,
            values: { ...startValues(table, view, base, mayWrite), ...values },
          }
        if (act([edit], `Add a record from ${template.name}`)) open(id)
      }}
    />
  ))
}
/** Beside the button that adds a record, for tables that have templates. */
export function AddFromTemplate(asked: Omit<Parameters<typeof TemplateItems>[0], 'close'>): ReactNode {
  return templatesOf(asked.table).length === 0 ? null : (
    <PopupPress icon="down" says={say('Add from a template')} shown={false}>
      {(close) => (
        <div className="at-menu">
          <TemplateItems {...asked} close={close} />
        </div>
      )}
    </PopupPress>
  )
}
