import type { ReactNode } from 'react'
import { say } from '../words/say.ts'
import { askBeside } from './hooks/ask-beside.ts'

export interface FileWish {
  readonly says: string
  readonly accept: string
  readonly onFiles: (files: readonly File[]) => void
  readonly off?: boolean | undefined
  readonly many?: boolean | undefined
  readonly camera?: boolean | undefined
}

export function FileField({ says, accept, onFiles, off, many, camera }: FileWish): ReactNode {
  return (
    <input
      type="file"
      hidden
      aria-label={says}
      accept={accept}
      multiple={many}
      disabled={off}
      capture={camera === true ? 'environment' : undefined}
      onChange={(event) => {
        const files = [...(event.currentTarget.files ?? [])]
        event.currentTarget.value = ''
        if (files.length > 0) onFiles(files)
      }}
    />
  )
}
export function ChooseFiles({
  shown,
  chosen,
  ...wish
}: FileWish & { readonly shown?: string; readonly chosen?: string | undefined }): ReactNode {
  return (
    <span className="ao-choose-file">
      <button
        type="button"
        className="ao-press"
        data-look="plain"
        disabled={wish.off}
        onClick={(event) => {
          askBeside(event.currentTarget)
        }}
      >
        {shown ?? wish.says}
      </button>
      <FileField {...wish} />
      {chosen === undefined ? null : <span className="ao-chosen-file">{chosen}</span>}
    </span>
  )
}
export function DropFiles(wish: FileWish): ReactNode {
  return (
    <>
      <button
        type="button"
        className="ao-drop-files"
        disabled={wish.off}
        onClick={(event) => {
          askBeside(event.currentTarget)
        }}
        onDragOver={(event) => {
          event.preventDefault()
        }}
        onDrop={(event) => {
          event.preventDefault()
          wish.onFiles([...event.dataTransfer.files])
        }}
      >
        <b>{wish.says}</b>
        <span>{say('or drop it here')}</span>
      </button>
      <FileField {...wish} />
    </>
  )
}
