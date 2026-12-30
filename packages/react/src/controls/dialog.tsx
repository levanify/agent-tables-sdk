import type { ReactNode } from 'react'
import { say, sayHeard } from '../words/say.ts'
import { Press } from './press.tsx'

export const open = (dialog: HTMLDialogElement | null): void => {
  if (dialog !== null && !dialog.open) dialog.showModal()
}
export function Dialog({
  title,
  close,
  done,
  doneSays = say('Save'),
  problem,
  children,
  wide,
}: {
  readonly title: string
  readonly close: () => void
  readonly done?: () => void
  readonly doneSays?: string
  readonly problem?: string | undefined
  readonly children: ReactNode
  readonly wide?: boolean
}): ReactNode {
  return (
    <dialog
      ref={open}
      className="ao ao-question at-dialog"
      data-wide={wide}
      aria-label={title}
      onClose={(event) => {
        if (event.target === event.currentTarget) close()
      }}
      onKeyDown={(event) => event.stopPropagation()}
      onPaste={(event) => event.stopPropagation()}
      onCopy={(event) => event.stopPropagation()}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          event.stopPropagation()
          done?.()
        }}
      >
        <h2>{title}</h2>
        <div className="at-dialog-body">{children}</div>
        {problem === undefined ? null : (
          <p className="ao-wrong" role="alert">
            {sayHeard(problem)}
          </p>
        )}
        <div className="ao-question-buttons">
          <Press says={done === undefined ? say('Close') : say('Cancel')} look="plain" onPress={close} />
          {done === undefined ? null : (
            <button type="submit" className="ao-press" data-look="main">
              {doneSays}
            </button>
          )}
        </div>
      </form>
    </dialog>
  )
}
export function Confirm({
  title,
  says,
  doneSays,
  close,
  done,
}: {
  readonly title: string
  readonly says: string
  readonly doneSays: string
  readonly close: () => void
  readonly done: () => void
}): ReactNode {
  return (
    <dialog ref={open} className="ao ao-question" aria-label={title} onClose={close}>
      <h2>{title}</h2>
      <p>{says}</p>
      <div className="ao-question-buttons">
        <Press says={say('Cancel')} look="plain" onPress={close} />
        <Press
          says={doneSays}
          look="danger"
          onPress={() => {
            done()
            close()
          }}
        />
      </div>
    </dialog>
  )
}
