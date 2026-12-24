import {
  type Base,
  canReplace,
  fieldsOf,
  nameOf,
  type Replaced,
  type Row,
  replaced,
  replacingEdits,
  type Table,
} from '@agent-tables/engine'
import { type ReactNode, useDeferredValue, useState } from 'react'
import { useMayWrite } from '../../cells/base-now.ts'
import type { Act } from '../../cells/input.tsx'
import { Dialog } from '../../controls/dialog.tsx'
import { Press } from '../../controls/press.tsx'
import { say, sayCount } from '../../words/say.ts'

const atOnce = 100
const keyOf = ({ record, field }: Replaced): string => `${record} ${field}`
/** Finds text in the records of a view, shows what would change, and changes what stays ticked. */
export function FindReplace({
  act,
  base,
  table,
  rows,
  close,
}: {
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly rows: readonly Row[]
  readonly close: () => void
}): ReactNode {
  const [find, setFind] = useState(''),
    [replace, setReplace] = useState(''),
    [matchCase, setMatchCase] = useState(false),
    [whole, setWhole] = useState(false),
    [only, setOnly] = useState(''),
    [left, leave] = useState<ReadonlySet<string>>(new Set()),
    [count, setCount] = useState(atOnce)
  const wanted = useDeferredValue(find),
    mayWrite = useMayWrite()
  const fields = fieldsOf(table).filter((field) => canReplace(field) && mayWrite(table, field)),
    asked = { find: wanted, replace, matchCase, whole },
    all = replaced(base, table, rows, only === '' ? fields : fields.filter(({ id }) => id === only), asked),
    ready = all.filter((one) => one.problem === undefined && !left.has(keyOf(one)))

  return (
    <Dialog
      title={say('Find and replace')}
      wide
      close={close}
      doneSays={
        ready.length === 0
          ? say('Replace')
          : sayCount(ready.length, 'Replace in {count} cell', 'Replace in {count} cells')
      }
      done={() => {
        // Enter can come before the list has caught up with what was typed.
        if (wanted !== find || ready.length === 0) return
        const says = `Replace “${find.slice(0, 80)}” with “${replace.slice(0, 80)}”`
        if (act(replacingEdits(table.id, ready), says)) close()
      }}
    >
      <div className="ao-pair">
        <label className="ao-field">
          {say('Find')}
          <input
            className="ao-input"
            autoFocus
            maxLength={1_000}
            value={find}
            onChange={(event) => setFind(event.currentTarget.value)}
          />
        </label>
        <label className="ao-field">
          {say('Replace with')}
          <input
            className="ao-input"
            maxLength={10_000}
            value={replace}
            onChange={(event) => setReplace(event.currentTarget.value)}
          />
        </label>
      </div>
      <label className="ao-field">
        {say('In')}
        <select className="ao-input" value={only} onChange={(event) => setOnly(event.currentTarget.value)}>
          <option value="">{say('All fields with text, numbers, dates or one choice')}</option>
          {fields.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="at-tick">
        <input type="checkbox" checked={matchCase} onChange={(event) => setMatchCase(event.currentTarget.checked)} />
        {say('Match capitals')}
      </label>
      <label className="at-tick">
        <input type="checkbox" checked={whole} onChange={(event) => setWhole(event.currentTarget.checked)} />
        {say('Whole cells only')}
      </label>
      <p role="status">
        {wanted === ''
          ? say('Looks through the records of this view')
          : all.length === 0
            ? say('Nothing found')
            : sayCount(all.length, 'Found in {count} cell', 'Found in {count} cells')}
      </p>
      <ul className="ao-list at-long at-ticks">
        {all.slice(0, count).map((one) => {
          const { record, field, before, after, problem } = one,
            key = keyOf(one)
          return (
            <li key={key}>
              <label>
                <input
                  type="checkbox"
                  checked={problem === undefined && !left.has(key)}
                  disabled={problem !== undefined}
                  onChange={(event) =>
                    leave(new Set(event.currentTarget.checked ? [...left].filter((id) => id !== key) : [...left, key]))
                  }
                />
                <span className="at-change">
                  <span className="ao-quiet">
                    {nameOf(base, table, record)} · {table.fields[field]?.name}
                  </span>
                  <span>
                    <del>{before}</del> <ins>{after === '' ? say('Blank') : after}</ins>
                  </span>
                  {problem === undefined ? null : <span className="ao-wrong">{problem}</span>}
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      {all.length <= count ? null : (
        <Press
          says={say('Show more ({count})', { count: all.length - count })}
          onPress={() => setCount(count + atOnce)}
        />
      )}
    </Dialog>
  )
}
