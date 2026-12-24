import { type Field, isByAi, type Row, type Table } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { type AiHome, limitSays } from '../../ai-host.ts'
import { Dialog } from '../../controls/dialog.tsx'
import { Press } from '../../controls/press.tsx'
import { messageOf, useResource } from '../../resource.ts'

const records = (many: number) => `${many.toLocaleString('en-US')} ${many === 1 ? 'record' : 'records'}`
/** Has AI write a field in many records at once, after saying how many. */
export function AiRun({
  ai,
  table,
  rows,
  field,
  close,
}: {
  readonly ai: AiHome
  readonly table: Table
  /** The records of the view. */
  readonly rows: readonly Row[]
  readonly field: Field
  readonly close: () => void
}): ReactNode {
  const { value: now, error } = useResource(ai.now),
    [all, setAll] = useState(false),
    [problem, setProblem] = useState<string>()
  const blank = rows.filter(({ values }) => values[field.id] === undefined),
    byHand = rows.length - blank.length - rows.filter((row) => isByAi(row, field.id)).length
  const wanted = all ? rows : blank,
    queue = now?.queueOf(table.id, field.id),
    waiting = queue?.waiting.size ?? 0,
    failed = queue?.problems.size ?? 0
  const attempt = (work: Promise<void>, after?: () => void) => {
    setProblem(undefined)
    work.then(after, (reason: unknown) => setProblem(messageOf(reason)))
  }
  const run = () =>
    attempt(
      ai.run(
        table.id,
        field.id,
        wanted.map(({ id }) => id),
      ),
      close,
    )
  return (
    <Dialog
      title={`Write ${field.name} with AI`}
      close={close}
      problem={problem ?? error}
      {...(now?.isOn === true && wanted.length > 0 ? { done: run, doneSays: `Write ${records(wanted.length)}` } : {})}
    >
      {now === undefined ? null : !now.isOn ? (
        <p>This server has no key for an AI service. Whoever runs it can set one with AI_KEY.</p>
      ) : (
        <>
          <fieldset className="at-options">
            <legend>In the records of this view</legend>
            <label className="at-tick">
              <input type="radio" name="at-ai-which" checked={!all} onChange={() => setAll(false)} />
              {`Only where ${field.name} is blank: ${records(blank.length)}`}
            </label>
            <label className="at-tick">
              <input type="radio" name="at-ai-which" checked={all} onChange={() => setAll(true)} />
              {`All: ${records(rows.length)}`}
            </label>
          </fieldset>
          {all && byHand > 0 ? (
            <p className="ao-wrong">{`In ${records(byHand)} there is a value that AI did not write. It is replaced too.`}</p>
          ) : null}
          <p className="ao-quiet">{limitSays(now)}</p>
          {wanted.length <= now.mostADay - now.usedToday ? null : (
            <p className="ao-wrong">This is more than AI may still be asked today. The rest waits for the next days.</p>
          )}
          {waiting + failed === 0 ? null : (
            <div className="at-ai-line">
              <p>{`Waiting: ${records(waiting)}. With a problem: ${records(failed)}.`}</p>
              <span className="ao-sides">
                <Press
                  look="plain"
                  says={waiting > 0 ? 'Stop what waits' : 'Clear the problems'}
                  onPress={() => attempt(ai.stop(table.id, field.id))}
                />
              </span>
            </div>
          )}
        </>
      )}
    </Dialog>
  )
}
