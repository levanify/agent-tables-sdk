import {
  asFilter,
  type Base,
  type Field,
  type Filter,
  type fileKinds,
  hasOptions,
  mostAsked,
  type Question,
  type Rule,
  rulesIn,
  type Section,
  type Table,
} from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { IconPress, Press } from '../../controls/press.tsx'
import { Rules } from '../dialogs/rules.tsx'
import { freshRule } from '../fields.ts'
import { Text } from './text.tsx'

/** Where the questions come from, and the fields that a condition can be about. */
interface Context {
  readonly base: Base
  readonly table: Table
  readonly before: readonly Field[]
}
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

/** When something is asked or shown. It can only depend on questions before it. */
function Condition({
  says,
  base,
  table,
  before,
  when,
  change,
}: Context & {
  readonly says: string
  readonly when: Question['when']
  readonly change: (condition: { readonly when?: Filter | Rule }) => void
}): ReactNode {
  const [first] = before
  if (when !== undefined)
    return (
      <div className="ao-field">
        {says}
        <Rules
          base={base}
          table={table}
          fields={before}
          filter={asFilter(when)}
          change={(next) => change(rulesIn(next).length === 0 ? {} : { when: next })}
        />
      </div>
    )
  return first === undefined ? null : (
    <div>
      <Press says={`${says}…`} onPress={() => change({ when: freshRule(first) })} />
    </div>
  )
}
export function SectionEditor({
  section,
  change,
  base,
  table,
  before,
  ...moves
}: Moves & Context & { readonly section: Section; readonly change: (section: Section) => void }): ReactNode {
  const { when, ...plain } = section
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
      <Condition
        says={section.page ? 'Show this page only when' : 'Show this section only when'}
        base={base}
        table={table}
        before={before}
        when={when}
        change={(condition) => change({ ...plain, ...condition })}
      />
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
}: Moves &
  Context & {
    readonly field: Field
    readonly question: Question
    readonly change: (question: Question) => void
  }): ReactNode {
  const { when, options, ...plain } = question,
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
      {field.kind === 'files' ? (
        <FilesAsked question={question} change={change} />
      ) : field.kind === 'link' ? (
        <p className="ao-said" data-kind="warn">
          Anyone with the link to this form can search the names of the records in{' '}
          {base.tables[field.table]?.name ?? 'the other table'} that this field offers.
        </p>
      ) : (
        <label className="at-tick">
          <input
            type="checkbox"
            checked={question.hidden === true}
            onChange={(event) => change({ ...question, hidden: event.currentTarget.checked })}
          />
          Hidden, filled from the address only
        </label>
      )}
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
      <Condition
        says="Ask only when"
        base={base}
        table={table}
        before={before}
        when={when}
        change={(next) => change({ ...plain, ...offers, ...next })}
      />
    </div>
  )
}
/** Which files people outside can send, and how many. */
function FilesAsked({
  question,
  change,
}: {
  readonly question: Question
  readonly change: (question: Question) => void
}): ReactNode {
  const { most, ...rest } = question
  return (
    <>
      <label className="ao-field">
        People can send
        <select
          className="ao-input"
          value={question.takes ?? 'any'}
          onChange={(event) => change({ ...question, takes: event.currentTarget.value as (typeof fileKinds)[number] })}
        >
          <option value="any">Any file</option>
          <option value="pictures">Pictures</option>
          <option value="pdf">PDF files</option>
        </select>
      </label>
      <Text
        says="Most files in one answer"
        value={most === undefined ? '' : String(most)}
        placeholder={String(mostAsked)}
        save={(text) => change(text === '' ? rest : { ...rest, most: Number(text) })}
      />
      <p className="ao-quiet">
        Anyone with the link can send files, which take up room in this base. They are not checked for viruses.
      </p>
    </>
  )
}
