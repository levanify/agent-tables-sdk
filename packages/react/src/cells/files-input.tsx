import {
  type Field,
  filesIn,
  type HeldFile,
  isRefusal,
  packFile,
  type Row,
  sizeText,
  type Table,
  type Value,
} from '@agent-tables/engine'
import { type ClipboardEvent, type DragEvent, type ReactNode, useState } from 'react'
import { DropFiles } from '../controls/choose-files.tsx'
import { Popup } from '../controls/popup.tsx'
import { IconPress } from '../controls/press.tsx'
import type { BaseHost } from '../host.ts'
import { attempt } from '../resource.ts'
import { say, sayCount } from '../words/say.ts'
import { useMayWrite } from './base-now.ts'
import { Download, FilesShow, Thumb, Viewer } from './files.tsx'
import type { Act } from './input.tsx'

/** The files of one record in one field. */
export interface FilesPlace {
  readonly host: BaseHost
  readonly act: Act
  readonly table: Table
  readonly row: Row
  readonly field: Field
}
const write = ({ act, table, row, field }: FilesPlace, files: readonly HeldFile[], says: string): boolean =>
  act(
    [
      {
        edit: 'setValues',
        table: table.id,
        records: [{ id: row.id, values: { [field.id]: files.map(packFile) } }],
      },
    ],
    says,
  )
/** Sends files to where the base keeps them. Gives those that arrived, and says what is wrong with the others. */
export async function keepFiles(host: BaseHost, chosen: readonly File[]): Promise<readonly HeldFile[]> {
  const added: HeldFile[] = []
  if (host.files === undefined) host.say(say('Files cannot be added here'))
  else
    for (const one of chosen) {
      const file = await host.files.add(one)
      if (isRefusal(file)) host.say(file.message)
      else added.push(file)
    }
  return added
}
/** Keeps files, and then puts them in the record after the ones it has by then. */
export async function addFiles(place: FilesPlace, chosen: readonly File[]): Promise<void> {
  const { host, table, row, field } = place,
    added = await keepFiles(host, chosen)
  if (added.length === 0) return
  const now = host.view().base.tables[table.id]?.records[row.id]?.values[field.id]
  write(
    place,
    [...filesIn(now), ...added],
    added.length === 1 ? `Add the file ${added[0]?.name.slice(0, 200)}` : `Add ${added.length} files`,
  )
}
/** Makes an element take files that are dropped on it, or pasted while it has the focus. */
export function takesFiles(take: ((files: readonly File[]) => void) | undefined) {
  if (take === undefined) return {}
  const use = (event: DragEvent | ClipboardEvent, files: readonly File[]) => {
    // The button that takes files as well has done so already.
    if (files.length === 0 || event.defaultPrevented) return
    event.preventDefault()
    event.stopPropagation()
    take(files)
  }
  return {
    onDragOver: (event: DragEvent) => {
      if (event.dataTransfer.types.includes('Files')) event.preventDefault()
    },
    onDrop: (event: DragEvent) => use(event, [...event.dataTransfer.files]),
    onPaste: (event: ClipboardEvent) => {
      // Text from a spreadsheet brings a picture of itself along.
      const isTyping = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement
      if (!isTyping) use(event, [...event.clipboardData.files])
    },
  }
}

/** A file that is let go beside its cell would replace the page with itself, so there it cannot be let go. */
export function keepPage(event: DragEvent): void {
  if (event.defaultPrevented || !event.dataTransfer.types.includes('Files')) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'none'
}

/** The files of a record with all that can be done to them. */
export function FilesField(place: FilesPlace & { readonly mayEdit: boolean }): ReactNode {
  const { host, row, field, mayEdit } = place
  const [viewed, view] = useState<string>(),
    [adding, setAdding] = useState(0)
  const files = filesIn(row.values[field.id])
  const add = (chosen: readonly File[]) => {
    const done = () => setAdding((count) => count - chosen.length)
    setAdding((count) => count + chosen.length)
    attempt(() => addFiles(place, chosen), done, done)
  }
  const take = mayEdit && host.files !== undefined ? add : undefined
  return (
    // It can have the focus itself, so that a click in here or a cell that opens is enough to paste a picture.
    <div className="at-files" role="group" aria-label={field.name} tabIndex={-1} data-start {...takesFiles(take)}>
      <ul>
        {files.map((file, at) => (
          <li key={file.id}>
            <button
              type="button"
              className="ao-press"
              aria-label={say('Look at {name}', { name: file.name })}
              onClick={() => view(file.id)}
            >
              <Thumb file={file} />
            </button>
            {mayEdit ? (
              <input
                key={file.name}
                className="ao-input"
                aria-label={say('Name of {name}', { name: file.name })}
                title={sizeText(file.size)}
                maxLength={200}
                defaultValue={file.name}
                onBlur={(event) => {
                  const name = event.currentTarget.value.trim()
                  if (name === '') event.currentTarget.value = file.name
                  else if (name !== file.name)
                    write(
                      place,
                      files.map((one) => (one === file ? { ...one, name } : one)),
                      'Rename a file',
                    )
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                }}
              />
            ) : (
              <span className="at-cut">{file.name}</span>
            )}
            <Download file={file} />
            {!mayEdit ? null : (
              <>
                <IconPress
                  icon="up"
                  says={say('Move {name} up', { name: file.name })}
                  off={at === 0}
                  onPress={() => write(place, moved(files, at, at - 1), 'Move a file')}
                />
                <IconPress
                  icon="down"
                  says={say('Move {name} down', { name: file.name })}
                  off={at === files.length - 1}
                  onPress={() => write(place, moved(files, at, at + 1), 'Move a file')}
                />
                <IconPress
                  icon="close"
                  says={say('Remove {name}', { name: file.name })}
                  onPress={() =>
                    write(
                      place,
                      files.filter((one) => one !== file),
                      'Remove a file',
                    )
                  }
                />
              </>
            )}
          </li>
        ))}
      </ul>
      {take === undefined ? null : <DropFiles says={say('Add files')} accept="" many onFiles={take} />}
      <span className="ao-quiet" role="status">
        {adding === 0 ? '' : sayCount(adding, 'Adding a file…', 'Adding {count} files…')}
      </span>
      {viewed === undefined ? null : <Viewer files={files} start={viewed} close={() => view(undefined)} />}
    </div>
  )
}
function moved(files: readonly HeldFile[], from: number, to: number): readonly HeldFile[] {
  const next = [...files]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

/** A cell of the grid. Files dropped on it are added, and a double click on one opens it. */
export function FilesCell({
  value,
  close,
  ...place
}: FilesPlace & {
  readonly value: Value | undefined
  /** Set while somebody works on the files of this cell. */
  readonly close: (() => void) | undefined
}): ReactNode {
  const [viewed, view] = useState<string>(),
    files = filesIn(value),
    mayEdit = useMayWrite()(place.table, place.field)
  return (
    <span
      className="at-cell-shown at-files-cell"
      {...takesFiles(mayEdit ? (chosen) => void addFiles(place, chosen) : undefined)}
      onDoubleClick={(event) => {
        const thumb = (event.target as Element).closest('.at-thumb'),
          file = files.find((_, at) => event.currentTarget.querySelectorAll('.at-thumb')[at] === thumb)
        if (thumb === null || file === undefined) return
        event.stopPropagation()
        view(file.id)
      }}
    >
      {value === undefined ? null : <FilesShow value={value} />}
      {viewed === undefined ? null : <Viewer files={files} start={viewed} close={() => view(undefined)} />}
      {close === undefined ? null : (
        <Popup says={place.field.name} close={close} wide>
          <FilesField {...place} mayEdit={mayEdit} />
        </Popup>
      )}
    </span>
  )
}
