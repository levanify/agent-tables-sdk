import {
  aiOf,
  atLeast,
  authorName,
  canType,
  cell,
  type Field,
  fieldsIn,
  fieldsOf,
  nameField,
  nameOf,
  type Row,
  recordsOf,
  type Table,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { mayBuildIn, useMayWrite } from '../cells/base-now.ts'
import { addFiles, FilesField, takesFiles } from '../cells/files-input.tsx'
import { type Act, PickField, pickFor, ValueInput } from '../cells/input.tsx'
import { RichField } from '../cells/rich.tsx'
import { CellShow } from '../cells/show.tsx'
import { Icon } from '../controls/icon.tsx'
import { MenuItem, PopupPress } from '../controls/popup.tsx'
import { IconPress } from '../controls/press.tsx'
import { RecordExtensions } from '../extensions/extension.tsx'
import { type BaseHost, type BaseView, newId } from '../host.ts'
import { messageOf } from '../resource.ts'
import { say, sayWhen } from '../words/say.ts'
import { AiLine } from './ai-press.tsx'
import { Comments } from './comments.tsx'
import { NameDialog } from './dialogs/name-dialog.tsx'
import { PrintRecords } from './print/print-records.tsx'
import { RecordHistory } from './record-history.tsx'
import { kindIcons } from './views/kind-icons.ts'

export interface Opened {
  readonly table: string
  readonly record: string
  /** The records it is shown among, in their order. All of the table if left out. */
  readonly among?: readonly string[]
}
export function RecordPanel({
  host,
  act,
  view,
  opened,
  open,
  close,
}: {
  readonly host: BaseHost
  readonly act: Act
  readonly view: BaseView
  readonly opened: Opened
  readonly open: (next: Opened) => void
  readonly close: () => void
}): ReactNode {
  const mayWrite = useMayWrite(),
    { base } = view,
    table = base.tables[opened.table],
    row = table?.records[opened.record]
  if (table === undefined || row === undefined) return null
  const forFiles = fieldsOf(table).find((field) => field.kind === 'files' && mayWrite(table, field))
  const among = (opened.among ?? recordsOf(table).map(({ id }) => id)).filter((id) => table.records[id] !== undefined),
    at = among.indexOf(row.id)
  const goTo = (record: string | undefined) => {
    if (record !== undefined) open({ ...opened, record })
  }
  const last = among.length - 1
  return (
    <aside
      className="ao-panel at-record"
      aria-label={nameOf(base, table, row.id)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') close()
      }}
      // Files that miss their field go in the first one that holds files.
      {...takesFiles(
        forFiles === undefined
          ? undefined
          : (files) => void addFiles({ host, act, table, row, field: forFiles }, files),
      )}
    >
      <div className="ao-panel-head">
        <IconPress icon="up" says={say('Previous record')} off={at < 1} onPress={() => goTo(among[at - 1])} />
        <IconPress
          icon="down"
          says={say('Next record')}
          off={at < 0 || at === last}
          onPress={() => goTo(among[at + 1])}
        />
        <span className="at-cut">{nameOf(base, table, row.id)}</span>
        <span className="ao-spread" />
        <PanelMenu
          key={row.id}
          act={act}
          view={view}
          table={table}
          row={row}
          address={host.recordAddress?.(table.id, row.id)}
          say={host.say}
          copied={(record) => open({ ...opened, record, among: among.toSpliced(at + 1, 0, record) })}
          deleted={close}
        />
        <Watch host={host} view={view} table={table} row={row} />
        <IconPress icon="close" says={say('Close')} onPress={close} />
      </div>
      <div key={row.id} className="ao-panel-part">
        {(host.visits === undefined ? fieldsOf(table) : shownFields(table)).map((field) => (
          <div key={field.id} className="ao-field">
            <span className="at-field-name">
              <Icon name={kindIcons[field.kind]} />
              {field.name}
            </span>
            {field.description === undefined ? null : <span className="ao-quiet">{field.description}</span>}
            <FieldOfRecord
              host={host}
              act={act}
              view={view}
              table={table}
              row={row}
              field={field}
              mayWrite={mayWrite(table, field)}
              open={open}
            />
            {aiOf(field) === undefined || host.ai === undefined ? null : (
              <AiLine host={host} ai={host.ai} table={table} row={row} field={field} mayEdit={mayWrite(table, field)} />
            )}
          </div>
        ))}
        {host.visits !== undefined ? null : (
          <p className="ao-quiet">
            {say('Made by {name} on {when}', { name: authorName(base, row.by), when: sayWhen(row.at) })}
          </p>
        )}
      </div>
      {host.visits !== undefined ? null : (
        <>
          <RecordExtensions table={table} row={row} />
          <Comments key={`comments ${row.id}`} host={host} act={act} view={view} table={table} row={row} />
        </>
      )}
      {host.recordHistory === undefined ? null : (
        <RecordHistory key={`history ${row.id}`} load={host.recordHistory} view={view} table={table} row={row} />
      )}
    </aside>
  )
}
/** Visitors see one view. What it hides is only there to draw it. */
function shownFields(table: Table): readonly Field[] {
  const [view] = Object.values(table.views)
  return view === undefined
    ? []
    : fieldsIn(table, view).filter((field) => field === nameField(table) || !view.hidden.includes(field.id))
}
/** Being told about a record. Everybody who can open the base can watch. */
function Watch({
  host,
  view: { watching },
  table,
  row,
}: {
  readonly host: BaseHost
  readonly view: BaseView
  readonly table: Table
  readonly row: Row
}): ReactNode {
  const { watch } = host
  if (watch === undefined || watching === undefined) return null
  const isOn = watching.has(`${table.id}/${row.id}`)
  return (
    <IconPress
      icon="eye"
      says={say('Watch: be told when this record changes or somebody comments on it')}
      on={isOn}
      onPress={() => void watch(table.id, row.id, !isOn).catch((error: unknown) => host.say(messageOf(error)))}
    />
  )
}
export function FieldOfRecord({
  host,
  act,
  view: { base },
  table,
  row,
  field,
  mayWrite,
  open,
}: {
  readonly host: BaseHost
  readonly act: Act
  readonly view: BaseView
  readonly table: Table
  readonly row: Row
  readonly field: Field
  readonly mayWrite: boolean
  readonly open: (next: Opened) => void
}): ReactNode {
  const value = cell(base, table, row, field)
  if (field.kind === 'link') {
    const target = base.tables[field.table]
    return (
      <>
        {!Array.isArray(value) || target === undefined ? null : (
          <span className="at-chips">
            {(value as readonly string[]).map((id) => (
              <button
                key={id}
                type="button"
                className="at-chip at-record-chip"
                onClick={() => open({ table: target.id, record: id })}
              >
                {nameOf(base, target, id)}
              </button>
            ))}
          </span>
        )}
        {mayWrite ? (
          <PickField
            base={base}
            table={table}
            field={field}
            value={value}
            {...pickFor(host, act, table, row.id, field, value)}
          />
        ) : null}
      </>
    )
  }
  if (field.kind === 'files')
    return <FilesField host={host} act={act} table={table} row={row} field={field} mayEdit={mayWrite} />
  if (!mayWrite)
    return (
      <span className="at-read">
        <CellShow base={base} table={table} field={field} value={value} isOpen />
      </span>
    )
  if (field.kind === 'choice' || field.kind === 'choices' || field.kind === 'person')
    return (
      <PickField
        base={base}
        table={table}
        field={field}
        value={value}
        {...pickFor(host, act, table, row.id, field, value)}
      />
    )
  const input = (
    <ValueInput
      field={field}
      value={value}
      save={(next) =>
        act(
          [{ edit: 'setValues', table: table.id, records: [{ id: row.id, values: { [field.id]: next } }] }],
          `Change ${field.name}`,
        )
      }
    />
  )
  return field.kind === 'long' && field.rich === true ? (
    <RichField text={String(value ?? '')} name={field.name}>
      {input}
    </RichField>
  ) : (
    input
  )
}
function PanelMenu({
  act,
  view: { base, role, limited },
  table,
  row,
  address,
  say: tell,
  copied,
  deleted,
}: {
  readonly act: Act
  readonly view: BaseView
  readonly table: Table
  readonly row: Row
  readonly address: string | undefined
  readonly say: (message: string) => void
  readonly copied: (record: string) => void
  readonly deleted: () => void
}): ReactNode {
  const [isNaming, setNaming] = useState(false),
    [hasLink, setLink] = useState(false),
    [isPrinting, setPrinting] = useState(false)
  const mayEdit = atLeast(role, 'editor')
  const saveTemplate = (name: string): boolean => {
    const own = nameField(table)
    const values = Object.fromEntries(
      fieldsOf(table).flatMap((field) => {
        const value = !canType(field) || field === own ? undefined : cell(base, table, row, field)
        return value === undefined ? [] : [[field.id, value]]
      }),
    )
    return act([{ edit: 'addTemplate', table: table.id, name, values }], `Add the template ${name}`)
  }
  return (
    <>
      {address === undefined ? null : (
        <IconPress
          icon={hasLink ? 'check' : 'link'}
          says={hasLink ? say('Link copied') : say('Copy a link to this record')}
          onPress={() =>
            void navigator.clipboard.writeText(address).then(
              () => setLink(true),
              () => tell(say('This browser does not let the page copy. The link is {address}', { address })),
            )
          }
        />
      )}
      <IconPress icon="print" says={say('Print this record')} onPress={() => setPrinting(true)} />
      {!mayEdit ? null : (
        <PopupPress icon="more" says={say('Menu of this record')} shown={false}>
          {(close) => {
            const run = (work: () => void) => () => {
              close()
              work()
            }
            return (
              <div className="at-menu">
                <MenuItem
                  icon="duplicate"
                  says={say('Duplicate')}
                  off={table.source !== undefined}
                  onPress={run(() => {
                    const id = `r_${newId()}`,
                      edit = { edit: 'duplicateRecords', table: table.id, records: [{ id: row.id, as: id }] }
                    if (act([edit], 'Duplicate a record')) copied(id)
                  })}
                />
                {!mayBuildIn({ role, limited }) ? null : (
                  <MenuItem
                    icon="plus"
                    says={say('Save as a template')}
                    off={table.source !== undefined}
                    onPress={run(() => setNaming(true))}
                  />
                )}
                <MenuItem
                  icon="bin"
                  says={say('Delete')}
                  off={table.source !== undefined}
                  onPress={run(() => {
                    if (act([{ edit: 'deleteRecords', table: table.id, records: [row.id] }], 'Delete a record'))
                      deleted()
                  })}
                />
              </div>
            )
          }}
        </PopupPress>
      )}
      {isPrinting ? <PrintRecords base={base} table={table} rows={[row]} close={() => setPrinting(false)} /> : null}
      {isNaming ? (
        <NameDialog title={say('Save as a template')} name="" close={() => setNaming(false)} save={saveTemplate} />
      ) : null}
    </>
  )
}
