import { type FormEvent, type ReactNode, useState } from 'react'
import { messageOf } from './resource.ts'

/** Runs one action at a time and keeps what went wrong. */
export function useAction() {
  const [state, setState] = useState<{ readonly busy: boolean; readonly error?: string }>({ busy: false })
  const run = async (work: () => Promise<unknown>): Promise<void> => {
    if (state.busy) return
    setState({ busy: true })
    try {
      await work()
      setState({ busy: false })
    } catch (error) {
      setState({ busy: false, error: messageOf(error) })
    }
  }
  return { ...state, run }
}
export function Form({
  children,
  onSend,
}: {
  readonly children: ReactNode
  readonly onSend: (fields: FormData, form: HTMLFormElement) => void
}): ReactNode {
  return (
    <form
      className="aw-form"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault()
        onSend(new FormData(event.currentTarget), event.currentTarget)
      }}
    >
      {children}
    </form>
  )
}
export function Dialog({
  title,
  close,
  children,
}: {
  readonly title: string
  readonly close: () => void
  readonly children: ReactNode
}): ReactNode {
  return (
    <dialog ref={openDialog} className="ao ao-question" aria-label={title} onClose={close}>
      <div className="aw-row">
        <h2>{title}</h2>
        <span className="ao-spread" />
        <button type="button" className="ao-press" onClick={close}>
          Close
        </button>
      </div>
      {children}
    </dialog>
  )
}
const openDialog = (dialog: HTMLDialogElement | null): void => {
  if (dialog !== null && !dialog.open) dialog.showModal()
}
export const Wrong = ({ error }: { readonly error: string | undefined }): ReactNode =>
  error === undefined ? null : (
    <p role="alert" className="ao-wrong">
      {error}
    </p>
  )

export function CopyField({ label, value }: { readonly label: string; readonly value: string }): ReactNode {
  const [copied, setCopied] = useState(false)
  return (
    <label className="ao-field">
      {label}
      <span className="aw-row">
        <input className="ao-input" readOnly value={value} onFocus={(event) => event.currentTarget.select()} />
        <button
          type="button"
          className="ao-press"
          data-look="plain"
          onClick={() =>
            void navigator.clipboard.writeText(value).then(
              () => setCopied(true),
              () => undefined,
            )
          }
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </span>
    </label>
  )
}
export const when = (at: string): string =>
  new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
