import { recordsOf } from '@agent-tables/engine'
import { type Extension, type ExtensionProps, newId, Press, say, sayCount } from '@agent-tables/react'
import { type ReactNode, useState } from 'react'
import {
  type CleanWay,
  changesOf,
  cleanEdits,
  mostParts,
  type Separator,
  separators,
  splitEdits,
  splitOf,
  textFields,
  ways,
} from './clean.ts'

const mostShown = 8
type Task = CleanWay | 'split'
type Scope = 'all' | 'view' | 'chosen'

function CleanText({ mayWrite, mayBuild, table, rows, chosen, edit, say: tell }: ExtensionProps): ReactNode {
  const [picked, pick] = useState<string>(),
    [wanted, setTask] = useState<Task>('trim'),
    [separator, setSeparator] = useState<Separator>(' '),
    [scope, setScope] = useState<Scope>('all')
  // The rules can change while this is open.
  const task = wanted === 'split' && !mayBuild ? 'trim' : wanted
  const fields = table === undefined ? [] : textFields(table).filter((field) => mayWrite(table, field)),
    field = fields.find(({ id }) => id === picked) ?? fields[0]
  if (table === undefined || field === undefined)
    return <p className="ao-quiet">{say('Open a table that has a field with text that you can change.')}</p>
  const some = { all: recordsOf(table), view: rows, chosen }[scope],
    changes = task === 'split' ? [] : changesOf(some, field, task),
    split = task === 'split' ? splitOf(table, some, field, separator) : undefined
  const preview =
    split === undefined
      ? changes.map(({ record, before, after }) => ({ record, before, after }))
      : split.records.map(({ record, before, parts }) => ({ record, before, after: parts.join(' | ') }))
  const run = () => {
    const isDone =
      split === undefined
        ? edit(cleanEdits(table, field, changes), `Clean up ${field.name}`)
        : edit(splitEdits(table, split, newId), `Split ${field.name}`)
    if (isDone)
      tell(
        split === undefined
          ? sayCount(changes.length, 'Changed {count} record', 'Changed {count} records')
          : sayCount(split.records.length, 'Split {count} record', 'Split {count} records'),
      )
  }
  return (
    <>
      <label className="ao-field">
        {say('Field')}
        <select className="ao-input" value={field.id} onChange={(event) => pick(event.currentTarget.value)}>
          {fields.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="ao-field">
        {say('What to do')}
        <select className="ao-input" value={task} onChange={(event) => setTask(event.currentTarget.value as Task)}>
          {(Object.keys(ways()) as CleanWay[]).map((way) => (
            <option key={way} value={way}>
              {ways()[way]}
            </option>
          ))}
          {mayBuild ? <option value="split">{say('Split into new fields')}</option> : null}
        </select>
      </label>
      {task !== 'split' ? null : (
        <label className="ao-field">
          {say('Split at')}
          <select
            className="ao-input"
            value={separator}
            onChange={(event) => setSeparator(event.currentTarget.value as Separator)}
          >
            {(Object.keys(separators()) as Separator[]).map((one) => (
              <option key={one} value={one}>
                {separators()[one]}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="ao-field">
        {say('In')}
        <select className="ao-input" value={scope} onChange={(event) => setScope(event.currentTarget.value as Scope)}>
          <option value="all">{say('All records')}</option>
          <option value="view">{say('The records of this view')}</option>
          <option value="chosen">{say('The chosen records')}</option>
        </select>
      </label>
      {preview.length === 0 ? (
        <p className="ao-quiet" role="status">
          {scope === 'chosen' && chosen.length === 0
            ? say('Choose some records in the grid first.')
            : task === 'split'
              ? say('No text has {separator} in it.', { separator: separators()[separator] })
              : say('Nothing to change. It is clean already.')}
        </p>
      ) : (
        <>
          <p role="status">
            {split === undefined
              ? sayCount(changes.length, '{count} record would change:', '{count} records would change:')
              : sayCount(
                  split.records.length,
                  '{count} record would fill the new fields {fields}, at most {most}. {name} stays.',
                  '{count} records would fill the new fields {fields}, at most {most}. {name} stays.',
                  { fields: split.names.join(', '), most: mostParts, name: field.name },
                )}
          </p>
          <div className="at-numbers">
            <table>
              <thead>
                <tr>
                  <th scope="col">{say('Now')}</th>
                  <th scope="col">{say('Afterwards')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.slice(0, mostShown).map(({ record, before, after }) => (
                  <tr key={record}>
                    {/* Spaces are often what it is about, so they show. */}
                    <td style={{ whiteSpace: 'pre-wrap', textAlign: 'start' }}>{before}</td>
                    <td style={{ whiteSpace: 'pre-wrap', textAlign: 'start' }}>{after}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.length <= mostShown ? null : (
            <span className="ao-quiet">
              {sayCount(preview.length - mostShown, 'and {count} more record', 'and {count} more records')}
            </span>
          )}
          <Press
            look="main"
            says={
              split === undefined
                ? sayCount(changes.length, 'Change {count} record', 'Change {count} records')
                : sayCount(split.records.length, 'Split {count} record', 'Split {count} records')
            }
            onPress={run}
          />
        </>
      )}
    </>
  )
}
export const cleanText: Extension = {
  id: 'clean-text',
  get name() {
    return say('Clean up text')
  },
  icon: 'alignLeft',
  get about() {
    return say('Takes away extra spaces, changes capitals, or splits a field, and shows first what would change.')
  },
  panel: CleanText,
}
