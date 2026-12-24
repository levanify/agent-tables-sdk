import { type FormulaFunction, fieldsOf, formulaFunctions, patternLimit, type Table } from '@agent-tables/engine'
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from 'react'
import { say, sayCount, sayHeard } from '../../words/say.ts'

const namesShown = 4
const fits = ({ name, kind, says }: FormulaFunction, words: readonly string[]): boolean => {
  const all = `${name} ${kind} ${says} ${sayHeard(says)}`.toLowerCase()
  return words.every((word) => all.includes(word))
}
/** The functions with these words, those with the first word in their name before the others. */
function found(search: string): readonly FormulaFunction[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean),
    inName = ({ name }: FormulaFunction) => name.toLowerCase().includes(words[0] ?? '')
  const all = formulaFunctions.filter((one) => fits(one, words))
  return [...all.filter(inName), ...all.filter((one) => !inName(one))]
}

/** Where a formula is written, with a list of the functions it can use. */
export function FormulaBox({
  table,
  formula,
  change,
}: {
  readonly table: Table
  readonly formula: string
  readonly change: (formula: string) => void
}): ReactNode {
  const box = useRef<HTMLTextAreaElement>(null),
    search = useRef<HTMLInputElement>(null),
    list = useRef<HTMLDivElement>(null),
    hint = useId()
  const [words, setWords] = useState('')
  const shown = found(words)
  /** Puts the function where the cursor is, around what is selected. */
  const put = ({ name }: FormulaFunction) => {
    const area = box.current
    if (area === null) return
    const { selectionStart: start, selectionEnd: end, value } = area
    area.setRangeText(`${name}(${value.slice(start, end)})`, start, end, 'end')
    if (start === end) area.setSelectionRange(start + name.length + 1, start + name.length + 1)
    area.focus()
    change(area.value)
  }
  const move = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const all: (Element | null)[] = [search.current, ...(list.current?.querySelectorAll('button') ?? [])],
      at = all.indexOf(document.activeElement)
    const next = all[at + (event.key === 'ArrowDown' ? 1 : -1)]
    if (next instanceof HTMLElement) next.focus()
  }
  return (
    <>
      <label className="ao-field">
        {say('Formula')}
        <textarea
          ref={box}
          className="ao-input at-formula"
          rows={3}
          spellCheck={false}
          placeholder={'{Price} * {Amount}'}
          aria-describedby={hint}
          value={formula}
          onChange={(event) => change(event.currentTarget.value)}
        />
      </label>
      <span id={hint} className="ao-quiet">
        {say('Fields go in braces: {fields}', {
          fields: fieldsOf(table)
            .slice(0, namesShown)
            .map(({ name }) => `{${name}}`)
            .join(', '),
        })}
        {/regex_/i.test(formula) ? `. ${sayHeard(patternLimit)}` : null}
      </span>
      <fieldset className="at-functions" onKeyDown={move}>
        <legend>{say('Functions')}</legend>
        <input
          ref={search}
          className="ao-input"
          type="search"
          aria-label={say('Find a function')}
          placeholder={say('Find a function')}
          value={words}
          onChange={(event) => setWords(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            // Enter here takes the first function, and does not save the field.
            event.preventDefault()
            if (shown[0] !== undefined) put(shown[0])
          }}
        />
        <div ref={list} className="at-function-list">
          {shown.map((one) => (
            // The arrows lead here, so that Tab does not stop at every function on its way to Save.
            <button key={one.name} type="button" tabIndex={-1} className="at-function" onClick={() => put(one)}>
              <code>{one.written}</code>
              <span>{sayHeard(one.says)}</span>
              <code className="ao-quiet">
                {one.example}
                {one.gives === undefined ? '' : ` = ${one.gives === '' ? say('blank') : one.gives}`}
              </code>
            </button>
          ))}
        </div>
        <span className="ao-quiet" role="status">
          {shown.length === 0
            ? say('No function has these words')
            : sayCount(
                shown.length,
                '{count} function. The arrow keys go through them',
                '{count} functions. The arrow keys go through them',
              )}
        </span>
      </fieldset>
    </>
  )
}
