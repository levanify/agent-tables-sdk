import { type FocusEvent, type HTMLInputTypeAttribute, type KeyboardEvent, type ReactNode, useState } from 'react'
import { BothWrote } from './both-wrote.tsx'

interface Draft {
  readonly text: string
  /** What the value was when somebody began to type. */
  readonly before: string
  readonly isSaved: boolean
}
/** A box that saves when the person leaves it. What they type stays there, also when the value changes meanwhile. */
export function TextInput({
  name,
  now,
  save,
  rows,
  ...rest
}: {
  readonly name: string
  readonly now: string
  readonly save: (text: string) => void
  /** With rows, it takes several lines. */
  readonly rows?: number
  readonly 'aria-label': string
  readonly type?: HTMLInputTypeAttribute
  readonly inputMode?: 'decimal' | undefined
  readonly maxLength?: number
  readonly placeholder?: string
}): ReactNode {
  const [draft, setDraft] = useState<Draft>(),
    [asking, ask] = useState<HTMLElement>()
  // A text that was refused stays in the box. One that was taken is the value now.
  if (draft?.isSaved === true && draft.before !== now) setDraft(undefined)
  const isNew = draft !== undefined && draft.text !== draft.before && draft.text !== now,
    bothWrote = isNew && !draft.isSaved && draft.before !== now
  const keep = (text: string) => {
    save(text)
    setDraft({ text, before: now, isSaved: true })
  }
  const shared = {
    ...rest,
    className: 'ao-input',
    value: draft?.text ?? now,
    onChange: ({ currentTarget: { value: text } }: { currentTarget: { value: string } }) =>
      setDraft({ text, before: draft?.isSaved === false ? draft.before : now, isSaved: false }),
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (!isNew) return setDraft(undefined)
      if (!bothWrote) return keep(draft.text)
      // What holds the box may close when it is left, and this one is not done.
      event.stopPropagation()
      ask(event.currentTarget)
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.nativeEvent.isComposing) return
      if (event.key === 'Enter' && rows === undefined) event.preventDefault()
      else if (event.key !== 'Escape') return
      else if (bothWrote) {
        event.stopPropagation()
        // The browser closes an open dialog on Escape, also the one that this very press opens.
        event.preventDefault()
      }
      event.currentTarget.blur()
    },
  }
  return (
    <>
      {rows === undefined ? <input {...shared} /> : <textarea rows={rows} {...shared} />}
      {asking === undefined || draft === undefined ? null : (
        <BothWrote
          name={name}
          theirs={now}
          mine={draft.text}
          keep={() => {
            ask(undefined)
            keep(draft.text)
          }}
          take={() => {
            ask(undefined)
            setDraft(undefined)
          }}
          back={() => {
            ask(undefined)
            asking.focus()
          }}
        />
      )}
    </>
  )
}
