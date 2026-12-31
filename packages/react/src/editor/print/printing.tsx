import type { Field } from '@agent-tables/engine'
import { Effect } from 'effect'
import { type ReactNode, type RefCallback, useState } from 'react'
import { Dialog } from '../../controls/dialog.tsx'
import { say, sayCount } from '../../words/say.ts'
import { askAbove, type Paper, papers, type Way } from './paper.ts'

const nextFrame = Effect.callback<void>((resume) => {
  const frame = requestAnimationFrame(() => resume(Effect.void))
  return Effect.sync(() => cancelAnimationFrame(frame))
})
/** Prints once pictures are there and charts have their size. The name of the page becomes the name of a PDF. */
const printWhenReady =
  (title: string, done: () => void): RefCallback<HTMLElement> =>
  (part) => {
    if (part === null) return undefined
    const stopped = new AbortController(),
      { signal } = stopped,
      before = document.title
    const pictures = [...part.querySelectorAll('img')]
    for (const picture of pictures) picture.loading = 'eager'
    // A picture that cannot be shown does not keep the others from being printed.
    const print = Effect.forEach(
      pictures,
      (picture) => Effect.ignore(Effect.tryPromise({ try: () => picture.decode(), catch: () => 'broken' as const })),
      {
        concurrency: 'unbounded',
        discard: true,
      },
    ).pipe(
      Effect.timeoutOption('10 seconds'),
      Effect.andThen(nextFrame),
      Effect.andThen(nextFrame),
      Effect.andThen(
        Effect.sync(() => {
          window.addEventListener('afterprint', done, { signal })
          document.title = title
          window.print()
        }),
      ),
    )
    Effect.runFork(print, { signal })
    return () => {
      stopped.abort()
      if (document.title === title) document.title = before
    }
  }

interface Printed {
  readonly title: string
  /** What stands under the title. */
  readonly about: string
  readonly close: () => void
}
/** What goes on paper. It stands outside the screen until then, and the styles for print hide all the rest. */
export function PaperPart({
  title,
  about,
  close,
  way,
  children,
}: Printed & { readonly way: Way; readonly children: ReactNode }): ReactNode {
  // The same function as long as this is there, so that it prints once.
  const [print] = useState(() => printWhenReady(title, close))
  return (
    <div ref={print} className="at-print" style={{ width: papers[way].width }} inert>
      <style>{`@page { size: ${way}; margin: 12mm }`}</style>
      <header className="at-print-title">
        <h1>{title}</h1>
        <span>{about}</span>
      </header>
      {children}
    </div>
  )
}
/** Asks how to print, and then prints what `children` makes of the answer. */
export function Printing({
  title,
  about,
  close,
  start,
  count = 0,
  fields = [],
  shown = [],
  children,
}: Printed & {
  readonly start: Way
  /** How many records there are. */
  readonly count?: number
  /** The fields to choose from. The first one always prints. */
  readonly fields?: readonly Field[]
  readonly shown?: readonly Field[]
  readonly children: (paper: Paper, fields: ReadonlySet<string>) => ReactNode
}): ReactNode {
  const [way, setWay] = useState(start),
    [picked, pick] = useState<ReadonlySet<string>>(() => new Set(shown.map(({ id }) => id))),
    [step, setStep] = useState<'ask' | 'sure' | 'print'>('ask')
  if (step === 'print')
    return (
      <PaperPart title={title} about={about} close={close} way={way}>
        {children(papers[way], picked)}
      </PaperPart>
    )

  return (
    <Dialog
      title={say('Print {title}', { title })}
      close={close}
      done={() => setStep(count > askAbove && step === 'ask' ? 'sure' : 'print')}
      doneSays={step === 'sure' ? sayCount(count, 'Print {count} record', 'Print all {count} records') : say('Print')}
      problem={
        step === 'sure'
          ? sayCount(
              count,
              'That is {count} record. A filter in the view makes it less.',
              'That is {count} records, which takes a while and a lot of paper. A filter in the view makes it less.',
            )
          : undefined
      }
    >
      <fieldset className="at-condition">
        <legend>{say('The page is')}</legend>
        {(['portrait', 'landscape'] as const).map((one) => (
          <label key={one} className="at-tick">
            <input type="radio" name="way" checked={way === one} onChange={() => setWay(one)} />
            {one === 'portrait' ? say('Upright') : say('Sideways')}
          </label>
        ))}
      </fieldset>
      {fields.length < 2 ? null : (
        <fieldset className="at-condition">
          <legend>{say('Fields on it')}</legend>
          {fields.map(({ id, name }, at) => (
            <label key={id} className="at-tick">
              <input
                type="checkbox"
                disabled={at === 0}
                checked={at === 0 || picked.has(id)}
                onChange={() => {
                  const next = new Set(picked)
                  if (!next.delete(id)) next.add(id)
                  pick(next)
                }}
              />
              {name}
            </label>
          ))}
        </fieldset>
      )}
      <p className="ao-quiet">{say('To save a PDF, choose that in the window of the browser that comes next.')}</p>
    </Dialog>
  )
}
