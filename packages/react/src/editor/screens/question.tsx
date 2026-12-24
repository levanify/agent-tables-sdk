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
import { say } from '../../words/say.ts'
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
const Head = ({ says, removes, remove, up, down }: Moves & { readonly says: string; readonly removes: string }) => (
  <div className="ao-row">
    <b className="at-cut">{says}</b>
    <IconPress icon="up" says={say('Move {name} up', { name: says })} off={up === undefined} onPress={() => up?.()} />
    <IconPress
      icon="down"
      says={say('Move {name} down', { name: says })}
      off={down === undefined}
      onPress={() => down?.()}
    />
    <IconPress icon="close" says={removes} onPress={remove} />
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
      <Head
        says={section.heading || say('Section')}
        removes={say('Remove the section {name}', { name: section.heading })}
        {...moves}
      />
      <Text says={say('Heading')} value={section.heading} save={(heading) => change({ ...section, heading })} />
      <Text says={say('Text')} value={section.text} rows={2} save={(text) => change({ ...section, text })} />
      <label className="at-tick">
        <input
          type="checkbox"
          checked={section.page}
          onChange={(event) => change({ ...section, page: event.currentTarget.checked })}
        />
        {say('Start a new page here')}
      </label>
      <Condition
        says={section.page ? say('Show this page only when') : say('Show this section only when')}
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
      <Head says={field.name} removes={say('Remove the question {name}', { name: field.name })} {...moves} />
      {question.hidden === true ? (
        <p className="ao-quiet">{say('Nobody sees this one. It takes only what the address brings along.')}</p>
      ) : (
        <>
          <Text
            says={say('Question')}
            value={question.label ?? ''}
            placeholder={field.name}
            save={(label) => change({ ...question, label })}
          />
          <Text says={say('Help')} value={question.help ?? ''} save={(help) => change({ ...question, help })} />
          <label className="at-tick">
            <input
              type="checkbox"
              checked={question.required}
              onChange={(event) => change({ ...question, required: event.currentTarget.checked })}
            />
            {say('Needed')}
          </label>
        </>
      )}
      {field.kind === 'files' ? (
        <FilesAsked question={question} change={change} />
      ) : field.kind === 'link' ? (
        <p className="ao-said" data-kind="warn">
          {say(
            'Anyone with the link to this form can search the names of the records in {name} that this field offers.',
            { name: base.tables[field.table]?.name ?? say('the other table') },
          )}
        </p>
      ) : (
        <label className="at-tick">
          <input
            type="checkbox"
            checked={question.hidden === true}
            onChange={(event) => change({ ...question, hidden: event.currentTarget.checked })}
          />
          {say('Hidden, filled from the address only')}
        </label>
      )}
      {!hasOptions(field) ? null : (
        <>
          {question.hidden === true ? null : (
            <label className="ao-field">
              {say('Options shown as')}
              <select
                className="ao-input"
                value={question.look ?? 'list'}
                onChange={(event) => change({ ...question, look: event.currentTarget.value as 'list' | 'buttons' })}
              >
                <option value="list">{say('A list')}</option>
                <option value="buttons">{say('Buttons')}</option>
              </select>
            </label>
          )}
          <fieldset className="at-offers">
            <legend>{say('Options offered')}</legend>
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
              <p className="ao-quiet">{say('Without any option, this question is not asked.')}</p>
            )}
          </fieldset>
        </>
      )}
      <Condition
        says={say('Ask only when')}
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
        {say('People can send')}
        <select
          className="ao-input"
          value={question.takes ?? 'any'}
          onChange={(event) => change({ ...question, takes: event.currentTarget.value as (typeof fileKinds)[number] })}
        >
          <option value="any">{say('Any file')}</option>
          <option value="pictures">{say('Pictures')}</option>
          <option value="pdf">{say('PDF files')}</option>
        </select>
      </label>
      <Text
        says={say('Most files in one answer')}
        value={most === undefined ? '' : String(most)}
        placeholder={String(mostAsked)}
        save={(text) => change(text === '' ? rest : { ...rest, most: Number(text) })}
      />
      <p className="ao-quiet">
        {say('Anyone with the link can send files, which take up room in this base. They are not checked for viruses.')}
      </p>
    </>
  )
}
