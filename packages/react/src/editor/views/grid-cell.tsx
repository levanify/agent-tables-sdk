import { aiOf, type Base, type Cell, cell, type Field, type Json, type Row, type Table } from '@agent-tables/engine'
import {
  type ClipboardEvent,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useRef,
  useState,
} from 'react'
import { BothWrote } from '../../cells/both-wrote.tsx'
import { FilesCell } from '../../cells/files-input.tsx'
import { type Act, pickFor, Stars, typed, typeOf } from '../../cells/input.tsx'
import { Picker } from '../../cells/picker.tsx'
import { Scanner } from '../../cells/scan.tsx'
import { CellShow, isRight } from '../../cells/show.tsx'
import { SignDialog } from '../../cells/signature.tsx'
import { Icon } from '../../controls/icon.tsx'
import { Popup } from '../../controls/popup.tsx'
import type { BaseHost } from '../../host.ts'
import { say } from '../../words/say.ts'
import { AiPress } from '../ai-press.tsx'

/** Where to go when the writing is done. "leave" is for somebody who clicked elsewhere. */
export type After = 'stay' | 'down' | 'right' | 'left' | 'leave'
export interface Writing {
  /** Undefined keeps the value that is there. */
  readonly save: (value: Json | undefined, after: After) => void
  readonly close: () => void
  /** What the person typed to start with, which replaces the value. */
  readonly start: string | undefined
}
export function GridCell({
  host,
  act,
  base,
  table,
  row,
  field,
  mayEdit,
  writing,
}: {
  readonly host: BaseHost
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly row: Row
  readonly field: Field
  readonly mayEdit: boolean
  readonly writing: Writing | undefined
}): ReactNode {
  const value = cell(base, table, row, field)
  if (field.kind === 'files')
    return (
      <FilesCell host={host} act={act} table={table} row={row} field={field} value={value} close={writing?.close} />
    )
  if (writing !== undefined) {
    if (field.kind === 'choice' || field.kind === 'choices' || field.kind === 'link' || field.kind === 'person')
      return (
        <>
          <CellShow base={base} table={table} field={field} value={value} />
          <Popup says={field.name} close={writing.close}>
            <Picker
              base={base}
              field={field}
              value={value}
              {...pickFor(host, act, table, row.id, field, value)}
              done={writing.close}
              start={writing.start ?? ''}
            />
          </Popup>
        </>
      )
    if (field.kind === 'rating')
      return <Stars field={field} value={value} label={field.name} pick={(stars) => writing.save(stars, 'stay')} />
    if (field.kind === 'signature')
      return (
        <Apart>
          <SignDialog field={field} value={value} save={(next) => writing.save(next, 'stay')} close={writing.close} />
        </Apart>
      )
    return <TextWriting field={field} value={value} writing={writing} />
  }
  return (
    <>
      <span className="at-cell-shown" data-right={isRight(field, value)}>
        <CellShow base={base} table={table} field={field} value={value} />
      </span>
      {aiOf(field) === undefined || host.ai === undefined ? null : (
        <AiPress host={host} ai={host.ai} table={table} row={row} field={field} mayEdit={mayEdit} />
      )}
    </>
  )
}
/** What happens in a dialog is not meant for the cell underneath. */
const Apart = ({ children }: { readonly children: ReactNode }): ReactNode => (
  <span
    role="presentation"
    onPointerDown={(event) => event.stopPropagation()}
    onDoubleClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => event.stopPropagation()}
    onCopy={(event) => event.stopPropagation()}
    onPaste={(event) => event.stopPropagation()}
  >
    {children}
  </span>
)
const startWriting = (box: HTMLInputElement | HTMLTextAreaElement | null): void => {
  if (box === null || document.activeElement === box) return
  box.focus()
  if (box.type === 'text' || box instanceof HTMLTextAreaElement)
    box.setSelectionRange(box.value.length, box.value.length)
}
function TextWriting({
  field,
  value,
  writing: { save, close, start },
}: {
  readonly field: Field
  readonly value: Cell
  readonly writing: Writing
}): ReactNode {
  const now = typed(field, value),
    /** What was there when the box opened. Somebody else may have changed it since. */
    [before] = useState(now),
    ending = useRef<After | 'cancel' | 'scan'>('leave'),
    [isScanning, setScanning] = useState(false),
    [asked, ask] = useState<{ readonly box: HTMLElement; readonly mine: string; readonly after: After }>()
  const scan = () => {
    ending.current = 'scan'
    setScanning(true)
  }
  const shared = {
    ref: startWriting,
    className: 'at-writing',
    'aria-label': field.name,
    defaultValue: start ?? before,
    // Every way out goes through here, so nothing is saved twice.
    onBlur: ({ currentTarget: box }: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const text = box.value
      if (ending.current === 'scan') return
      if (ending.current === 'cancel') close()
      else if (text === before || text === now) save(undefined, ending.current)
      else if (now === before) save(text, ending.current)
      else ask({ box, mine: text, after: ending.current })
    },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      event.stopPropagation()
      if (event.nativeEvent.isComposing) return
      if (field.kind === 'barcode' && event.altKey && event.key === 'ArrowDown') {
        event.preventDefault()
        return scan()
      }
      const after =
        event.key === 'Tab'
          ? event.shiftKey
            ? 'left'
            : 'right'
          : event.key === 'Enter' && !(field.kind === 'long' && event.shiftKey)
            ? 'down'
            : undefined
      if (event.key !== 'Escape' && after === undefined) return
      event.preventDefault()
      ending.current = after ?? 'cancel'
      event.currentTarget.blur()
    },
    onPointerDown: (event: PointerEvent) => event.stopPropagation(),
    onDoubleClick: (event: MouseEvent) => event.stopPropagation(),
    onCopy: (event: ClipboardEvent) => event.stopPropagation(),
    onCut: (event: ClipboardEvent) => event.stopPropagation(),
    onPaste: (event: ClipboardEvent) => event.stopPropagation(),
  }
  const question =
    asked === undefined ? null : (
      <Apart>
        <BothWrote
          name={field.name}
          theirs={now}
          mine={asked.mine}
          keep={() => save(asked.mine, asked.after)}
          take={() => save(undefined, asked.after)}
          back={() => {
            ask(undefined)
            ending.current = 'leave'
            asked.box.focus()
          }}
        />
      </Apart>
    )
  if (field.kind === 'barcode')
    return (
      <>
        <input {...shared} type="text" aria-description={say('Alt with the arrow down scans it')} />
        <button
          type="button"
          className="ao-press at-scan"
          title={say('Scan (Alt with the arrow down)')}
          aria-label={say('Scan {name}', { name: field.name })}
          tabIndex={-1}
          // The box keeps the focus, because leaving it saves.
          onPointerDown={(event) => {
            event.preventDefault()
            event.stopPropagation()
          }}
          onClick={scan}
        >
          <Icon name="camera" />
        </button>
        {isScanning ? <Scanner field={field} found={(text) => save(text, 'stay')} close={close} /> : null}
        {question}
      </>
    )
  return (
    <>
      {field.kind === 'long' ? (
        <textarea {...shared} rows={5} />
      ) : (
        // Addresses are checked when saved, so a plain box is enough and can place the cursor.
        <input {...shared} type={field.kind === 'date' ? typeOf(field) : 'text'} />
      )}
      {question}
    </>
  )
}
