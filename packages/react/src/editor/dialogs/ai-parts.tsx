import {
  type AiSetting,
  type Field,
  fieldsOf,
  fieldTakes,
  type Kind,
  promptShown,
  type Table,
} from '@agent-tables/engine'
import { type ReactNode, useRef } from 'react'
import type { AiHome } from '../../ai-host.ts'
import { useResource } from '../../resource.ts'
import { say } from '../../words/say.ts'

const isRead = (field: Field) => field.kind !== 'files' && field.kind !== 'button'
/**
 * Prompts to start from. They read the field that most likely holds what there is to read. The prompts themselves are
 * kept in the base, so they stay English. Only their names are translated.
 */
export function aiStarts(
  table: Table,
  kind: Kind,
  field: Field | undefined,
): readonly { readonly says: string; readonly prompt: string }[] {
  const among = fieldsOf(table).filter((one) => one.id !== field?.id && isRead(one)),
    source = among.find((one) => one.kind === 'long') ?? among.find((one) => one.kind === 'text') ?? among[0]
  if (source === undefined) return []
  const from = `{${source.id}}`
  const own: Partial<Record<Kind, readonly (readonly [string, string])[]>> = {
    choice: [[say('Sort into a choice'), `Choose the option that fits ${from} best.`]],
    choices: [[say('Sort into choices'), `Choose every option that ${from} is about.`]],
    number: [[say('Pull out a number'), `Take the total amount out of ${from}.`]],
    date: [[say('Pull out a date'), `Take the date by which something has to be done out of ${from}.`]],
    checkbox: [[say('Answer yes or no'), `Does ${from} ask for an answer?`]],
  }
  const text = [
    [say('Summarize'), `Sum up ${from} in one or two short sentences.`],
    [say('Pull out a value'), `Take the name of the company out of ${from}.`],
    [say('Translate'), `Translate ${from} into English.`],
    [say('Write a draft'), `Write a short, friendly reply to ${from}.`],
  ] as const
  return (own[kind] ?? (fieldTakes(kind, 'ai') ? text : [])).map(([says, prompt]) => ({
    says,
    prompt: promptShown(table, { prompt }),
  }))
}

/** What AI should write in a field. The prompt is typed with the names of fields in braces. */
export function AiParts({
  home,
  table,
  kind,
  field,
  ai,
  change,
}: {
  /** Undefined where no server could run it. */
  readonly home: AiHome | undefined
  readonly table: Table
  readonly kind: Kind
  readonly field: Field | undefined
  readonly ai: AiSetting | undefined
  readonly change: (ai: AiSetting | undefined) => void
}): ReactNode {
  const box = useRef<HTMLTextAreaElement>(null)
  if (!fieldTakes(kind, 'ai')) return null
  const starts = aiStarts(table, kind, field)
  const insert = (id: string) => {
    if (ai === undefined) return
    const { selectionStart: from = ai.prompt.length, selectionEnd: to = from } = box.current ?? {}
    change({
      ...ai,
      prompt: ai.prompt.slice(0, from) + promptShown(table, { prompt: `{${id}}` }) + ai.prompt.slice(to),
    })
  }
  return (
    <fieldset className="at-options">
      <legend>{say('AI')}</legend>
      <label className="at-tick">
        <input
          type="checkbox"
          checked={ai !== undefined}
          onChange={({ currentTarget: { checked } }) =>
            change(checked ? { prompt: starts[0]?.prompt ?? '', when: 'hand' } : undefined)
          }
        />
        {say('AI writes the value from other fields')}
      </label>
      {ai === undefined ? null : (
        <>
          {home === undefined ? <NoKey /> : <KeyNote home={home} />}
          <label className="ao-field">
            {say('Start with')}
            <select
              className="ao-input"
              value={starts.find(({ prompt }) => prompt === ai.prompt)?.says ?? ''}
              onChange={({ currentTarget: { value } }) => {
                const start = starts.find(({ says }) => says === value)
                if (start !== undefined) change({ ...ai, prompt: start.prompt })
              }}
            >
              <option value="">{say('My own prompt')}</option>
              {starts.map(({ says }) => (
                <option key={says}>{says}</option>
              ))}
            </select>
          </label>
          <div className="ao-field">
            <label className="ao-field">
              {say('What AI should write')}
              <textarea
                ref={box}
                className="ao-input"
                rows={4}
                maxLength={4_000}
                placeholder={say('Sum up {field} in one sentence', { field: `{${say('Notes')}}` })}
                value={ai.prompt}
                onChange={(event) => change({ ...ai, prompt: event.currentTarget.value })}
              />
            </label>
            <select
              className="ao-input"
              aria-label={say('Insert a field into the prompt')}
              value=""
              onChange={(event) => insert(event.currentTarget.value)}
            >
              <option value="">{say('Insert a field…')}</option>
              {fieldsOf(table)
                .filter((one) => one.id !== field?.id && isRead(one))
                .map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
            </select>
            <span className="ao-quiet">
              {say('AI reads only the fields in braces. They are sent to the AI service.')}
            </span>
          </div>
          <label className="ao-field">
            {say('When')}
            <select
              className="ao-input"
              value={ai.when}
              onChange={(event) => change({ ...ai, when: event.currentTarget.value as AiSetting['when'] })}
            >
              <option value="hand">{say('When somebody runs it')}</option>
              <option value="changed">{say('By itself, when a field in the prompt changes')}</option>
            </select>
            <span className="ao-quiet">
              {ai.when === 'changed'
                ? say(
                    'It fills blank values and renews its own. What somebody wrote over it stays, until AI is run there by hand.',
                  )
                : say('Run it from the menu of the column, or on one record.')}
            </span>
          </label>
        </>
      )}
    </fieldset>
  )
}
const NoKey = () => (
  <p className="ao-wrong">
    {say(
      'This server has no key for an AI service, so nothing is written yet. Whoever runs it can set one with AI_KEY.',
    )}
  </p>
)
function KeyNote({ home }: { readonly home: AiHome }): ReactNode {
  return useResource(home.now).value?.isOn === false ? <NoKey /> : null
}
