import {
  asFilter,
  type Base,
  type Field,
  hasOptions,
  type Question,
  rulesIn,
  type Section,
  type Table,
} from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { IconPress, Press } from '../../controls/press.tsx'
import { Rules } from '../dialogs/rules.tsx'
import { freshRule } from '../fields.ts'
import { Text } from './text.tsx'

interface Moves {
  readonly remove: () => void
  readonly up: (() => void) | undefined
  readonly down: (() => void) | undefined
}
const Head = ({ says, what, remove, up, down }: Moves & { readonly says: string; readonly what: string }) => (
  <div className="ao-row">
    <b className="at-cut">{says}</b>
    <IconPress icon="up" says={`Move ${says} up`} off={up === undefined} onPress={() => up?.()} />
    <IconPress icon="down" says={`Move ${says} down`} off={down === undefined} onPress={() => down?.()} />
    <IconPress icon="close" says={`Remove the ${what} ${says}`} onPress={remove} />
  </div>
)

export function SectionEditor({
  section,
  change,
  ...moves
}: Moves & { readonly section: Section; readonly change: (section: Section) => void }): ReactNode {
  return (
    <div className="ao-thread at-section-editor">
      <Head says={section.heading || 'Section'} what="section" {...moves} />
      <Text says="Heading" value={section.heading} save={(heading) => change({ ...section, heading })} />
      <Text says="Text" value={section.text} rows={2} save={(text) => change({ ...section, text })} />
      <label className="at-tick">
        <input
          type="checkbox"
          checked={section.page}
          onChange={(event) => change({ ...section, page: event.currentTarget.checked })}
        />
        Start a new page here
      </label>
    </div>
  )
}
export function QuestionEditor({
  base,
  table,
  field,
  question,
  before,
  change,
  ...moves
}: Moves & {
  readonly base: Base
  readonly table: Table
  readonly field: Field
  readonly question: Question
  readonly before: readonly Field[]
  readonly change: (question: Question) => void
}): ReactNode {
  const { when, options, ...plain } = question,
    [first] = before,
    offers = options === undefined ? {} : { options },
    condition = when === undefined ? {} : { when }
  return (
    <div className="ao-thread">
      <Head says={field.name} what="question" {...moves} />
      {question.hidden === true ? (
        <p className="ao-quiet">Nobody sees this one. It takes only what the address brings along.</p>
      ) : (
        <>
          <Text
            says="Question"
            value={question.label ?? ''}
            placeholder={field.name}
            save={(label) => change({ ...question, label })}
          />
          <Text says="Help" value={question.help ?? ''} save={(help) => change({ ...question, help })} />
          <label className="at-tick">
            <input
              type="checkbox"
              checked={question.required}
              onChange={(event) => change({ ...question, required: event.currentTarget.checked })}
            />
            Needed
          </label>
        </>
      )}
      <label className="at-tick">
        <input
          type="checkbox"
          checked={question.hidden === true}
          onChange={(event) => change({ ...question, hidden: event.currentTarget.checked })}
        />
        Hidden, filled from the address only
      </label>
      {!hasOptions(field) ? null : (
        <>
          {question.hidden === true ? null : (
            <label className="ao-field">
              Options shown as
              <select
                className="ao-input"
                value={question.look ?? 'list'}
                onChange={(event) => change({ ...question, look: event.currentTarget.value as 'list' | 'buttons' })}
              >
                <option value="list">A list</option>
                <option value="buttons">Buttons</option>
              </select>
            </label>
          )}
          <fieldset className="at-offers">
            <legend>Options offered</legend>
            <span className="at-ticks">
              {field.options.map(({ id, name }) => (
                <label key={id}>
                  <input
                    type="checkbox"
                    checked={options?.includes(id) !== false}
                    onChange={(event) => {
                      const next = field.options
                        .map((option) => option.id)
                        .filter((one) => (one === id ? event.currentTarget.checked : options?.includes(one) !== false))
                      change({
                        ...plain,
                        ...condition,
                        ...(next.length === field.options.length ? {} : { options: next }),
                      })
                    }}
                  />
                  {name}
                </label>
              ))}
            </span>
            {(options ?? field.options).length > 0 ? null : (
              <p className="ao-quiet">Without any option, this question is not asked.</p>
            )}
          </fieldset>
        </>
      )}
      {when !== undefined ? (
        <div className="ao-field">
          Ask only when
          <Rules
            base={base}
            table={table}
            fields={before}
            filter={asFilter(when)}
            change={(next) => change({ ...plain, ...offers, ...(rulesIn(next).length === 0 ? {} : { when: next }) })}
          />
        </div>
      ) : first === undefined ? null : (
        <div>
          <Press
            says="Ask only when…"
            onPress={() =>
              change({
                ...plain,
                ...offers,
                when: freshRule(first),
              })
            }
          />
        </div>
      )}
    </div>
  )
}
