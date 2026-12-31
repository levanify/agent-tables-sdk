import {
  type Answers,
  type Asked,
  filesIn,
  type HeldFile,
  hasOptions,
  isPicture,
  isRefusal,
  type OpenForm,
  prefilled,
  type Refusal,
  type Value,
} from '@agent-tables/engine'
import { Effect } from 'effect'
import type { ReactNode } from 'react'
import { useRef } from 'react'
import { ValueInput } from '../cells/input.tsx'
import { Press } from '../controls/press.tsx'
import { program, useProgram } from '../program.ts'
import { messageOf } from '../resource.ts'
import { say, sayHeard } from '../words/say.ts'
import { FilesAnswer, type FindRecords, RecordsAnswer } from './form-answers.tsx'
import { type Command, type Message, needsLook, pagesOf, startWith, textsIn, updateOf } from './form-state.ts'
import { forgetUnfinished, keepUnfinished, readUnfinished } from './unfinished.ts'

const nothingWrong: Readonly<Record<string, string>> = {}
/** A new page starts where a reader and the keyboard are. */
const startHere = (page: HTMLElement | null): void => page?.focus()
const hostOf = (address: string): string => new URL(address).host

type AddFile = (field: string, file: File) => Promise<HeldFile | Refusal>
type Send = (answers: Answers) => Promise<string | undefined>
function carryOut(
  command: Command,
  tell: (message: Message) => void,
  {
    open,
    place,
    box,
    send,
    go,
    addFile,
  }: {
    readonly open: OpenForm
    readonly place: string | undefined
    readonly box: { readonly current: HTMLElement | null }
    readonly send: Send
    readonly go: ((address: string) => void) | undefined
    readonly addFile: AddFile | undefined
  },
): Effect.Effect<void> {
  switch (command.do) {
    case 'add files':
      return Effect.gen(function* () {
        const { field, files } = command,
          problems = [...command.problems]
        for (const file of files) {
          if (addFile === undefined) break
          const held = yield* reasoned(() => addFile(field, file))
          if (typeof held === 'string') problems.push(held)
          else if (isRefusal(held)) problems.push(sayHeard(held.message))
          else
            tell({
              ...{ is: 'file added', field, file: held },
              ...(isPicture(held) ? { preview: URL.createObjectURL(file) } : {}),
            })
        }
        tell({ is: 'files done', field, problems })
      })
    case 'let go':
      return Effect.sync(() => {
        for (const preview of command.previews) URL.revokeObjectURL(preview)
      })
    case 'keep':
      return Effect.sync(() => place !== undefined && keepUnfinished(place, open, command.what))
    case 'forget':
      return Effect.sync(() => place !== undefined && forgetUnfinished(place))
    case 'show wrong':
      return Effect.sync(() =>
        requestAnimationFrame(() =>
          box.current?.querySelector<HTMLElement>('[data-wrong="true"] :is(input, select, textarea, button)')?.focus(),
        ),
      )
    case 'send':
      // What was sent has to be forgotten here too, even if nobody waits for the answer any more.
      return reasoned(() => send(command.answers)).pipe(
        Effect.andThen((problem) => Effect.sync(() => tell({ is: 'sent', problem }))),
        Effect.uninterruptible,
      )
    case 'go':
      return Effect.sync(() => go?.(command.to))
  }
}
/** What comes of it, or the reason why nothing did. */
const reasoned = <T,>(work: () => Promise<T>): Effect.Effect<T | string> =>
  Effect.tryPromise({ try: work, catch: messageOf }).pipe(Effect.catch((problem) => Effect.succeed(problem)))

/** A form as people outside fill it in. `send` gives the message to show if it did not work. */
export function FormPage({
  open,
  send,
  address = '',
  go,
  addFile,
  findRecords,
  keepAs,
}: {
  readonly open: OpenForm
  readonly send: Send
  /** The part of the address with answers to start with, such as "prefill_Name=Ada". */
  readonly address?: string
  /** Opens the address the form goes to after sending. Without it, people get a link. */
  readonly go?: (address: string) => void
  /** Keeps a file for the answer to this field. Without it, no files can be added. */
  readonly addFile?: AddFile
  /** Finds the records that a link question offers. Without it, none can be chosen. */
  readonly findRecords?: FindRecords
  /** The name under which this browser keeps unfinished answers, where the form offers that. */
  readonly keepAs?: string
}): ReactNode {
  const place = open.form.keeps === true ? keepAs : undefined
  const box = useRef<HTMLFormElement>(null)
  const [model, tell] = useProgram(() => {
    const start = prefilled(open, new URLSearchParams(address)),
      unfinished = place === undefined ? undefined : readUnfinished(place, open)
    return program(startWith(start, unfinished), updateOf(open, start, place !== undefined), (command, tell) =>
      carryOut(command, tell, { open, place, box, send, go, addFile }),
    )
  })
  const { form } = open,
    { answers, names, previews, adding, problem } = model,
    { pages, wrong, page, isLast, isWrong } = pagesOf(open, model)
  const title = (
    <header className="at-form-head" data-color={form.cover}>
      <h1>{form.name}</h1>
    </header>
  )
  if (model.state === 'sent')
    return (
      <div className="ao at-form" role="status">
        {title}
        <p>{form.thanks}</p>
        {form.next === undefined ? null : (
          <p>
            <a href={form.next} target={go === undefined ? '_blank' : undefined} rel="noreferrer noopener">
              {say('Go on to {host}', { host: hostOf(form.next) })}
            </a>
          </p>
        )}
        {form.again === false ? null : (
          <div>
            <Press look="plain" says={say('Send another answer')} onPress={() => tell({ is: 'start again' })} />
          </div>
        )}
      </div>
    )
  return (
    <form
      ref={box}
      className="ao at-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        tell({ is: 'go on' })
      }}
    >
      {title}
      {form.intro === '' || page > 0 ? null : <p>{form.intro}</p>}
      {pages.length < 2 ? null : (
        <label className="at-progress">
          <span>{say('Page {page} of {count}', { page: page + 1, count: pages.length })}</span>
          <progress max={pages.length} value={page + 1} />
        </label>
      )}
      <div
        key={page}
        className="at-form-page"
        ref={model.isMoved ? startHere : undefined}
        tabIndex={-1}
        role="group"
        aria-label={
          pages.length < 2 ? form.name : say('Page {page} of {count}', { page: page + 1, count: pages.length })
        }
      >
        {pages[page]?.map(({ section, questions }, index) => (
          <section key={index} aria-label={section?.heading || undefined}>
            {section === undefined || section.heading === '' ? null : <h2>{section.heading}</h2>}
            {section === undefined || section.text === '' ? null : <p>{section.text}</p>}
            {questions.map((one) => (
              <QuestionInput
                key={one.field.id}
                asked={one}
                answers={answers}
                wrong={(model.isChecked ? wrong : nothingWrong)[one.field.id]}
                answer={(value) => tell({ is: 'answer', field: one.field.id, value })}
              >
                {one.field.kind === 'files' ? (
                  <FilesAnswer
                    question={one.question}
                    label={saidOf(one)}
                    files={filesIn(textsIn(answers[one.field.id]) as Value)}
                    previews={previews}
                    isAdding={adding === one.field.id}
                    isBusy={adding !== undefined}
                    problem={model.fileProblems[one.field.id] || undefined}
                    add={addFile === undefined ? undefined : (files) => tell({ is: 'add files', to: one, files })}
                    remove={(file) => tell({ is: 'remove file', field: one.field.id, file })}
                  />
                ) : one.field.kind === 'link' ? (
                  <RecordsAnswer
                    field={one.field}
                    label={saidOf(one)}
                    chosen={textsIn(answers[one.field.id])}
                    names={names}
                    find={findRecords}
                    pick={(ids, known) =>
                      tell({
                        ...{ is: 'answer', field: one.field.id, value: ids },
                        ...(known === undefined ? {} : { names: { ...names, [known.id]: known.name } }),
                      })
                    }
                  />
                ) : null}
              </QuestionInput>
            ))}
          </section>
        ))}
      </div>
      {place === undefined ? null : (
        <label className="at-tick">
          <input
            type="checkbox"
            checked={model.isKeeping}
            onChange={(event) => tell({ is: 'keep', on: event.currentTarget.checked })}
          />
          {say('Save my unfinished answers in this browser, but no files')}
        </label>
      )}
      {problem === undefined || (problem === needsLook() && !pages.some((_, index) => isWrong(index))) ? null : (
        <p className="ao-wrong" role="alert">
          {problem}
        </p>
      )}
      <div className="ao-row at-form-foot">
        {page === 0 ? null : <Press look="plain" says={say('Back')} onPress={() => tell({ is: 'back' })} />}
        <button
          type="submit"
          className="ao-press"
          data-look="main"
          disabled={model.state === 'sending' || adding !== undefined}
        >
          {isLast ? say('Send') : say('Next')}
        </button>
      </div>
    </form>
  )
}
const saidOf = ({ question, field }: Asked): string => {
  const label = question.label || field.name
  return question.required ? say('{label}, needed', { label }) : label
}
function QuestionInput({
  asked: one,
  answers,
  answer,
  wrong,
  children,
}: {
  readonly asked: Asked
  readonly answers: Answers
  readonly answer: (value: Answers[string]) => void
  readonly wrong: string | undefined
  /** For what is not typed or ticked. */
  readonly children: ReactNode
}): ReactNode {
  const { question, field } = one,
    label = question.label || field.name,
    said = saidOf(one),
    value = answers[field.id] ?? undefined
  return (
    <div className="at-question" data-wrong={wrong !== undefined}>
      <span className="at-question-label">
        {label}
        {question.required ? <span aria-hidden="true"> *</span> : null}
      </span>
      {question.help === undefined || question.help === '' ? null : <span className="ao-quiet">{question.help}</span>}
      {children !== null ? (
        children
      ) : question.look === 'buttons' && hasOptions(field) ? (
        <OptionButtons
          name={field.id}
          label={said}
          options={field.options}
          isMany={field.kind === 'choices'}
          chosen={Array.isArray(value) ? (value as readonly string[]) : typeof value === 'string' ? [value] : []}
          pick={(ids) => answer(field.kind === 'choices' ? ids : (ids[0] ?? null))}
        />
      ) : (
        <ValueInput field={field} value={value as string | undefined} label={said} isLive save={answer} />
      )}
      {wrong === undefined ? null : (
        <span className="ao-wrong" role="alert">
          {sayHeard(wrong)}
        </span>
      )}
    </div>
  )
}
function OptionButtons({
  name,
  label,
  options,
  chosen,
  isMany,
  pick,
}: {
  readonly name: string
  readonly label: string
  readonly options: readonly { readonly id: string; readonly name: string }[]
  readonly chosen: readonly string[]
  readonly isMany: boolean
  readonly pick: (ids: readonly string[]) => void
}): ReactNode {
  return (
    <div className="at-option-buttons" role="group" aria-label={label}>
      {options.map(({ id, name: says }) => (
        <label key={id}>
          <input
            type={isMany ? 'checkbox' : 'radio'}
            name={name}
            checked={chosen.includes(id)}
            onChange={() =>
              pick(!isMany ? [id] : chosen.includes(id) ? chosen.filter((one) => one !== id) : [...chosen, id])
            }
            // A second click takes the answer back, which a radio button cannot do by itself.
            onClick={() => !isMany && chosen.includes(id) && pick([])}
          />
          {says}
        </label>
      ))}
    </div>
  )
}
