import { type ReactNode, useState } from 'react'
import { Dialog } from '../../controls/dialog.tsx'
import { say } from '../../words/say.ts'

export function NameDialog({
  title,
  name,
  save,
  close,
  doneSays,
}: {
  readonly title: string
  readonly name: string
  readonly save: (name: string) => boolean
  readonly close: () => void
  readonly doneSays?: string
}): ReactNode {
  const [next, setNext] = useState(name)
  return (
    <Dialog
      title={title}
      close={close}
      {...(doneSays === undefined ? {} : { doneSays })}
      done={() => {
        if (next.trim() !== '' && (next.trim() === name || save(next.trim()))) close()
      }}
    >
      <label className="ao-field">
        {say('Name')}
        <input
          className="ao-input"
          autoFocus
          maxLength={200}
          value={next}
          onChange={(event) => setNext(event.currentTarget.value)}
        />
      </label>
    </Dialog>
  )
}
