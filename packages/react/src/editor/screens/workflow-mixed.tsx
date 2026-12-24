import { fieldsOf, isRefusal, mixedIn, mixedShown, type Scope } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { say, sayHeard } from '../../words/say.ts'

/** What the records of each earlier step are called, by the ID of the step. */
export type StepNames = ReadonlyMap<string, string>

/** Text that can hold values: "Call {Name}". It is typed with names and kept with IDs. */
export function MixedText({
  says,
  value,
  save,
  scope,
  names,
  rows,
  hint,
  isBare = false,
}: {
  readonly says: string
  readonly value: string
  readonly save: (text: string) => void
  readonly scope: Scope
  readonly names: StepNames
  readonly rows?: number
  readonly hint?: string
  /** In a row that shows its name already. */
  readonly isBare?: boolean
}): ReactNode {
  const shown = mixedShown(scope, value),
    read = mixedIn(scope, value)
  const keep = (text: string) => {
    const kept = mixedIn(scope, text)
    // What does not fit stays as it was typed, with the reason below.
    save(isRefusal(kept) ? text : kept)
  }
  const shared = {
    className: 'ao-input',
    'aria-label': says,
    placeholder: hint,
    defaultValue: shown,
    onBlur: (event: { currentTarget: { value: string } }) => {
      if (event.currentTarget.value !== shown) keep(event.currentTarget.value)
    },
  }
  return (
    <div className="ao-field at-mixed">
      {isBare ? null : says}
      {rows === undefined ? <input key={shown} {...shared} /> : <textarea key={shown} rows={rows} {...shared} />}
      <select
        className="ao-input"
        aria-label={say('Insert a value into {name}', { name: says })}
        value=""
        onChange={(event) => {
          const box = event.currentTarget.parentElement?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
            'input, textarea',
          )
          const text = box?.value ?? shown,
            from = box?.selectionStart ?? text.length,
            to = box?.selectionEnd ?? from
          keep(`${text.slice(0, from)}{${event.currentTarget.value}}${text.slice(to)}`)
        }}
      >
        <option value="">{say('Insert a value…')}</option>
        {scope.table === undefined ? null : (
          <optgroup label={say('The record that set this off')}>
            {fieldsOf(scope.table).map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
            <option value="record">{say('Its ID')}</option>
          </optgroup>
        )}
        {scope.data === 'hook' ? (
          <optgroup label={say('The JSON that came in')}>
            <option value="hook.name">{say('Its part “name”, for you to change')}</option>
            <option value="hook">{say('All of it')}</option>
          </optgroup>
        ) : scope.data === 'comment' ? (
          <optgroup label={say('The comment')}>
            <option value="comment.text">{say('Its text')}</option>
            <option value="comment.by">{say('Who wrote it')}</option>
          </optgroup>
        ) : null}
        {[...scope.steps].map(([step, table]) => (
          <optgroup key={step} label={capital(names.get(step) ?? table.name)}>
            {fieldsOf(table).map(({ id, name }) => (
              <option key={id} value={`${step}.${id}`}>
                {name}
              </option>
            ))}
            <option value={step}>{say('How many')}</option>
          </optgroup>
        ))}
        {scope.scripts.size === 0 ? null : (
          <optgroup label={say('What scripts gave')}>
            {[...scope.scripts].map((step) => (
              <option key={step} value={`${step}.output`}>
                {capital(names.get(step) ?? say('the output of a script'))}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {isRefusal(read) ? <p className="ao-wrong">{sayHeard(read.message)}</p> : null}
    </div>
  )
}
export const capital = (text: string): string => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`
