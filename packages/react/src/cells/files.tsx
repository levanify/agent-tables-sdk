import { filesIn, type HeldFile, isPicture, sizeText, type Value } from '@agent-tables/engine'
import { createContext, type ReactNode, useContext, useState } from 'react'
import { Icon } from '../controls/icon.tsx'
import { IconPress } from '../controls/press.tsx'
import type { FileHome } from '../host.ts'
import { say } from '../words/say.ts'

/** Where the content of files is. It is undefined where files can only be shown by name. */
export const FilesFrom = createContext<FileHome | undefined>(undefined)

/** A small picture, or the end of the name for any other file. */
export function Thumb({ file }: { readonly file: HeldFile }): ReactNode {
  const address = useContext(FilesFrom)?.address(file)
  return isPicture(file) && address !== undefined ? (
    <img className="at-thumb" src={address} alt={file.name} title={file.name} loading="lazy" draggable={false} />
  ) : (
    <span className="at-thumb" role="img" aria-label={file.name} title={file.name}>
      {/\.(\w{1,4})$/.exec(file.name)?.[1] ?? <Icon name="file" />}
    </span>
  )
}
const mostShown = 12
export function FilesShow({ value }: { readonly value: Value }): ReactNode {
  const files = filesIn(value)
  return (
    <span className="at-chips">
      {files.slice(0, mostShown).map((file) => (
        <Thumb key={file.id} file={file} />
      ))}
      {files.length > mostShown ? <span className="ao-quiet">+{files.length - mostShown}</span> : null}
    </span>
  )
}
/** The first picture of a record, for the top of its card. */
export function Cover({ value }: { readonly value: Value | undefined }): ReactNode {
  const picture = filesIn(value).find(isPicture),
    address = useContext(FilesFrom)?.address
  const from = picture === undefined ? undefined : address?.(picture)
  return (
    <span className="at-cover">
      {from === undefined ? null : <img src={from} alt="" loading="lazy" draggable={false} />}
    </span>
  )
}

export function Download({ file }: { readonly file: HeldFile }): ReactNode {
  const address = useContext(FilesFrom)?.address(file, true)
  return address === undefined ? null : (
    <a
      className="ao-press"
      href={address}
      download={file.name}
      title={say('Download')}
      aria-label={say('Download {name}', { name: file.name })}
    >
      <Icon name="download" />
    </a>
  )
}
const openViewer = (dialog: HTMLDialogElement | null): void => {
  if (dialog !== null && !dialog.open) dialog.showModal()
}
/** One file after another, large. */
export function Viewer({
  files,
  start,
  close,
}: {
  readonly files: readonly HeldFile[]
  readonly start: string
  readonly close: () => void
}): ReactNode {
  const [id, show] = useState(start),
    address = useContext(FilesFrom)?.address
  const at = Math.max(
      0,
      files.findIndex((file) => file.id === id),
    ),
    file = files[at]
  // Somebody else can take the last file away while it is being looked at.
  if (file === undefined) return null
  const from = isPicture(file) ? address?.(file) : undefined
  const go = (steps: number) => show(files[(at + steps + files.length) % files.length]?.id ?? id)
  return (
    <dialog
      ref={openViewer}
      className="ao at-viewer"
      aria-label={say('Files')}
      onClose={(event) => {
        event.stopPropagation()
        close()
      }}
      // What happens in here is not meant for the cell, card or panel underneath.
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'ArrowRight') go(1)
        if (event.key === 'ArrowLeft') go(-1)
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onPaste={(event) => event.stopPropagation()}
      onCopy={(event) => event.stopPropagation()}
    >
      <header className="ao-row">
        <span className="at-cut" role="status">
          {file.name}
        </span>
        <span className="ao-quiet">
          {files.length === 1 ? '' : `${say('{at} of {count}', { at: at + 1, count: files.length })} · `}
          {sizeText(file.size)}
          {file.width === undefined ? '' : ` · ${file.width} × ${file.height}`}
        </span>
        <span className="ao-spread" />
        <Download file={file} />
        <IconPress icon="close" says={say('Close')} onPress={close} />
      </header>
      <div className="at-viewer-file">
        {from === undefined ? (
          <span className="ao-quiet">
            {address?.(file) === undefined ? say('This file is not here') : say('Download this file to open it')}
          </span>
        ) : (
          <img key={file.id} src={from} alt={file.name} />
        )}
      </div>
      {files.length === 1 ? null : (
        <footer className="ao-row">
          <IconPress icon="left" says={say('File before')} onPress={() => go(-1)} />
          <IconPress icon="right" says={say('Next file')} onPress={() => go(1)} />
        </footer>
      )}
    </dialog>
  )
}
