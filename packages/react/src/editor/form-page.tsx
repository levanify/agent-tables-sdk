import {
  type Answers,
  type Asked,
  asked,
  filesIn,
  type HeldFile,
  hasOptions,
  isPicture,
  isRefusal,
  mostAsked,
  type OpenForm,
  packFile,
  prefilled,
  type Refusal,
  submission,
  type Value,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { ValueInput } from '../cells/input.tsx'
import { Press } from '../controls/press.tsx'
import { say, sayHeard } from '../words/say.ts'
import { FilesAnswer, type FindRecords, RecordsAnswer } from './form-answers.tsx'
import { forgetUnfinished, keepUnfinished, readUnfinished } from './unfinished.ts'

const needsLook = () => say('Some answers need another look')
const nothingWrong: Readonly<Record<string, string>> = {}
/** A new page starts where a reader and the keyboard are. */
const startHere = (page: HTMLElement | null): void => page?.focus()
const hostOf = (address: string): string => new URL(address).host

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
  readonly send: (answers: Answers) => Promise<string | undefined>
  /** The part of the address with answers to start with, such as "prefill_Name=Ada". */
  readonly address?: string
  /** Opens the address the form goes to after sending. Without it, people get a link. */
  readonly go?: (address: string) => void
  /** Keeps a file for the answer to this field. Without it, no files can be added. */
  readonly addFile?: (field: string, file: File) => Promise<HeldFile | Refusal>
  /** Finds the records that a link question offers. Without it, none can be chosen. */
  readonly findRecords?: FindRecords
  /** The name under which this browser keeps unfinished answers, where the form offers that. */
  readonly keepAs?: string
}): ReactNode {
  const place = open.form.keeps === true ? keepAs : undefined
  const [start] = useState(() => prefilled(open, new URLSearchParams(address))),
    [unfinished] = useState(() => (place === undefined ? undefined : readUnfinished(place, open))),
    [answers, setAnswers] = useState<Answers>({ ...start, ...unfinished?.answers }),
    [names, setNames] = useState<Readonly<Record<string, string>>>(unfinished?.names ?? {}),
    [isKeeping, setKeeping] = useState(unfinished !== undefined),
    [previews, setPreviews] = useState<Readonly<Record<string, string>>>({}),
    [adding, setAdding] = useState<string>(),
    [fileProblems, setFileProblems] = useState<Readonly<Record<string, string>>>({}),
    [state, setState] = useState<'filling' | 'sending' | 'sent'>('filling'),
    [at, setAt] = useState(0),
    [isMoved, move] = useState(false),
    [isChecked, check] = useState(false),
    [problem, setProblem] = useState<string>()
  const { form } = open,
    { pages, wrong } = asked(open, answers)
  const turn = (page: number) => {
    setAt(page)
    move(true)
  }
  const answer = (field: string, value: Answers[string], known = names) => {
    setAnswers((now) => ({ ...now, [field]: value }))
    if (known !== names) setNames(known)
    if (isKeeping && place !== undefined)
      keepUnfinished(place, open, { answers: { ...answers, [field]: value }, names: known })
  }
  const removeFile = (field: string, file: HeldFile) => {
    const preview = previews[file.id]
    if (preview !== undefined) URL.revokeObjectURL(preview)
    setAnswers((now) => ({ ...now, [field]: textsIn(now[field]).filter((one) => one !== packFile(file)) }))
  }
  const addFiles = async ({ question, field }: Asked, chosen: readonly File[]) => {
    if (addFile === undefined || adding !== undefined) return
    const most = question.most ?? mostAsked,
      room = most - textsIn(answers[field.id]).length,
      problems =
        chosen.length > room
          ? [most === 1 ? say('Send only one file') : say('Send at most {most} files', { most })]
          : []
    setAdding(field.id)
    for (const file of chosen.slice(0, room)) {
      const held = await addFile(field.id, file)
      if (isRefusal(held)) {
        problems.push(sayHeard(held.message))
        continue
      }
      setAnswers((now) => ({ ...now, [field.id]: [...textsIn(now[field.id]), packFile(held)] }))
      if (isPicture(held)) {
        const preview = URL.createObjectURL(file)
        setPreviews((now) => ({ ...now, [held.id]: preview }))
      }
    }
    setFileProblems((now) => ({ ...now, [field.id]: problems.join('. ') }))
    setAdding(undefined)
  }
  const title = (
    <header className="at-form-head" data-color={form.cover}>
      <h1>{form.name}</h1>
    </header>
  )
  if (state === 'sent')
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
            <Press
              look="plain"
              says={say('Send another answer')}
              onPress={() => {
                for (const preview of Object.values(previews)) URL.revokeObjectURL(preview)
                setPreviews({})
                setAnswers(start)
                check(false)
                setProblem(undefined)
                turn(0)
                setState('filling')
              }}
            />
          </div>
        )}
      </div>
    )
  const page = Math.min(at, Math.max(0, pages.length - 1)),
    isLast = page >= pages.length - 1
  const isWrong = (index: number) =>
    pages[index]?.some(({ questions }) => questions.some(({ field }) => wrong[field.id] !== undefined)) === true
  const finish = async (box: HTMLElement) => {
    // Going on checks one page. Sending checks them all, and goes back to the first that needs a look.
    const bad = isLast ? pages.findIndex((_, index) => isWrong(index)) : isWrong(page) ? page : -1
    check(bad >= 0)
    setProblem(undefined)
    if (bad >= 0) {
      setProblem(needsLook())
      if (bad !== page) turn(bad)
      else
        requestAnimationFrame(() =>
          box.querySelector<HTMLElement>('[data-wrong="true"] :is(input, select, textarea, button)')?.focus(),
        )
      return
    }
    if (!isLast) return turn(page + 1)
    const ready = submission(open, answers)
    if (isRefusal(ready)) return setProblem(sayHeard(ready.message))
    setState('sending')
    const message = await send(answers)
    setState(message === undefined ? 'sent' : 'filling')
    setProblem(message)
    if (message === undefined && place !== undefined) forgetUnfinished(place)
    if (message === undefined && form.next !== undefined) go?.(form.next)
  }
  return (
    <form
      className="ao at-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void finish(event.currentTarget)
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
        ref={isMoved ? startHere : undefined}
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
                wrong={(isChecked ? wrong : nothingWrong)[one.field.id]}
                answer={(value) => answer(one.field.id, value)}
              >
                {one.field.kind === 'files' ? (
                  <FilesAnswer
                    question={one.question}
                    label={saidOf(one)}
                    files={filesIn(textsIn(answers[one.field.id]) as Value)}
                    previews={previews}
                    isAdding={adding === one.field.id}
                    isBusy={adding !== undefined}
                    problem={fileProblems[one.field.id] || undefined}
                    add={addFile === undefined ? undefined : (chosen) => void addFiles(one, chosen)}
                    remove={(file) => removeFile(one.field.id, file)}
                  />
                ) : one.field.kind === 'link' ? (
                  <RecordsAnswer
                    field={one.field}
                    label={saidOf(one)}
                    chosen={textsIn(answers[one.field.id])}
                    names={names}
                    find={findRecords}
                    pick={(ids, known) =>
                      answer(one.field.id, ids, known === undefined ? names : { ...names, [known.id]: known.name })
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
            checked={isKeeping}
            onChange={(event) => {
              const { checked } = event.currentTarget
              setKeeping(checked)
              if (checked) keepUnfinished(place, open, { answers, names })
              else forgetUnfinished(place)
            }}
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
        {page === 0 ? null : (
          <Press
            look="plain"
            says={say('Back')}
            onPress={() => {
              setProblem(undefined)
              turn(page - 1)
            }}
          />
        )}
        <button
          type="submit"
          className="ao-press"
          data-look="main"
          disabled={state === 'sending' || adding !== undefined}
        >
          {isLast ? say('Send') : say('Next')}
        </button>
      </div>
    </form>
  )
}
/** The files or records in an answer. */
const textsIn = (answer: Answers[string] | undefined): readonly string[] =>
  Array.isArray(answer) ? (answer as readonly string[]) : []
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
