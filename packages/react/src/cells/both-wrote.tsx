import type { ReactNode } from 'react'
import { open } from '../controls/dialog.tsx'
import { say } from '../words/say.ts'

/** Asks whose text stays, when somebody else changed a value while this person was writing it. */
export function BothWrote({
  name,
  theirs,
  mine,
  keep,
  take,
  back,
}: {
  readonly name: string
  readonly theirs: string
  readonly mine: string
  readonly keep: () => void
  readonly take: () => void
  /** Goes on writing. */
  readonly back: () => void
}): ReactNode {
  const title = say('{name} was changed while you were writing', { name })
  return (
    <dialog
      ref={open}
      className="ao ao-question at-dialog"
      aria-label={title}
      // It is closed by now, so what is behind it can have the focus again.
      onClose={({ currentTarget: { returnValue } }) =>
        returnValue === 'mine' ? keep() : returnValue === 'theirs' ? take() : back()
      }
      onKeyDown={(event) => event.stopPropagation()}
      onPaste={(event) => event.stopPropagation()}
      onCopy={(event) => event.stopPropagation()}
    >
      <form method="dialog">
        <h2>{title}</h2>
        <div className="at-dialog-body">
          <div className="ao-field">
            <span className="ao-quiet">{say('Now it says')}</span>
            <p className="at-both">{theirs}</p>
          </div>
          <div className="ao-field">
            <span className="ao-quiet">{say('You wrote')}</span>
            <p className="at-both">{mine}</p>
          </div>
        </div>
        <div className="ao-question-buttons">
          <button type="submit" value="" className="ao-press" data-look="plain">
            {say('Cancel')}
          </button>
          <button type="submit" value="theirs" className="ao-press" data-look="plain">
            {say('Take theirs')}
          </button>
          <button type="submit" value="mine" className="ao-press" data-look="main">
            {say('Keep mine')}
          </button>
        </div>
      </form>
    </dialog>
  )
}
