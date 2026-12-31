import { type Field, isByAi, type Row, type Table } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { type AiHome, limitSays } from '../../ai-host.ts'
import { Dialog } from '../../controls/dialog.tsx'
import { Press } from '../../controls/press.tsx'
import { attempt, useResource } from '../../resource.ts'
import { say, sayCount } from '../../words/say.ts'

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
  const work = (what: () => Promise<void>, after: () => void = () => undefined) => {
    setProblem(undefined)
    attempt(what, after, setProblem)
  }
  const run = () =>
    work(
      () =>
        ai.run(
          table.id,
          field.id,
          wanted.map(({ id }) => id),
        ),
      close,
    )
  return (
    <Dialog
      title={say('Write {name} with AI', { name: field.name })}
      close={close}
      problem={problem ?? error}
      {...(now?.isOn === true && wanted.length > 0
        ? { done: run, doneSays: sayCount(wanted.length, 'Write {count} record', 'Write {count} records') }
        : {})}
    >
      {now === undefined ? null : !now.isOn ? (
        <p>{say('This server has no key for an AI service. Whoever runs it can set one with AI_KEY.')}</p>
      ) : (
        <>
          <fieldset className="at-options">
            <legend>{say('In the records of this view')}</legend>
            <label className="at-tick">
              <input type="radio" name="at-ai-which" checked={!all} onChange={() => setAll(false)} />
              {sayCount(
                blank.length,
                'Only where {name} is blank: {count} record',
                'Only where {name} is blank: {count} records',
                { name: field.name },
              )}
            </label>
            <label className="at-tick">
              <input type="radio" name="at-ai-which" checked={all} onChange={() => setAll(true)} />
              {sayCount(rows.length, 'All: {count} record', 'All: {count} records')}
            </label>
          </fieldset>
          {all && byHand > 0 ? (
            <p className="ao-wrong">
              {sayCount(
                byHand,
                'In {count} record there is a value that AI did not write. It is replaced too.',
                'In {count} records there is a value that AI did not write. It is replaced too.',
              )}
            </p>
          ) : null}
          <p className="ao-quiet">{limitSays(now)}</p>
          {wanted.length <= now.mostADay - now.usedToday ? null : (
            <p className="ao-wrong">
              {say('This is more than AI may still be asked today. The rest waits for the next days.')}
            </p>
          )}
          {waiting + failed === 0 ? null : (
            <div className="at-ai-line">
              <p>
                {sayCount(waiting, 'Waiting: {count} record.', 'Waiting: {count} records.')}{' '}
                {sayCount(failed, 'With a problem: {count} record.', 'With a problem: {count} records.')}
              </p>
              <span className="ao-sides">
                <Press
                  look="plain"
                  says={waiting > 0 ? say('Stop what waits') : say('Clear the problems')}
                  onPress={() => work(() => ai.stop(table.id, field.id))}
                />
              </span>
            </div>
          )}
        </>
      )}
    </Dialog>
  )
}
