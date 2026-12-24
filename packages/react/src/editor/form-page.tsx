import {
  type Answers,
  type Asked,
  asked,
  hasOptions,
  isRefusal,
  type OpenForm,
  prefilled,
  submission,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { ValueInput } from '../cells/input.tsx'
import { Press } from '../controls/press.tsx'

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
}: {
  readonly open: OpenForm
  readonly send: (answers: Answers) => Promise<string | undefined>
  /** The part of the address with answers to start with, such as "prefill_Name=Ada". */
  readonly address?: string
  /** Opens the address the form goes to after sending. Without it, people get a link. */
  readonly go?: (address: string) => void
}): ReactNode {
  const [start] = useState(() => prefilled(open, new URLSearchParams(address))),
    [answers, setAnswers] = useState<Answers>(start),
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
              Go on to {hostOf(form.next)}
            </a>
          </p>
        )}
        {form.again === false ? null : (
          <div>
            <Press
              look="plain"
              says="Send another answer"
              onPress={() => {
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
      setProblem('Some answers need another look')
      if (bad !== page) turn(bad)
      else
        requestAnimationFrame(() =>
          box.querySelector<HTMLElement>('[data-wrong="true"] :is(input, select, textarea, button)')?.focus(),
        )
      return
    }
    if (!isLast) return turn(page + 1)
    const ready = submission(open, answers)
    if (isRefusal(ready)) return setProblem(ready.message)
    setState('sending')
    const message = await send(answers)
    setState(message === undefined ? 'sent' : 'filling')
    setProblem(message)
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
          <span>
            Page {page + 1} of {pages.length}
          </span>
          <progress max={pages.length} value={page + 1} />
        </label>
      )}
      <div
        key={page}
        className="at-form-page"
        ref={isMoved ? startHere : undefined}
        tabIndex={-1}
        role="group"
        aria-label={pages.length < 2 ? form.name : `Page ${page + 1} of ${pages.length}`}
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
                answer={(value) => setAnswers({ ...answers, [one.field.id]: value })}
              />
            ))}
          </section>
        ))}
      </div>
      {problem === undefined ? null : (
        <p className="ao-wrong" role="alert">
          {problem}
        </p>
      )}
      <div className="ao-row at-form-foot">
        {page === 0 ? null : (
          <Press
            look="plain"
            says="Back"
            onPress={() => {
              setProblem(undefined)
              turn(page - 1)
            }}
          />
        )}
        <button type="submit" className="ao-press" data-look="main" disabled={state === 'sending'}>
          {isLast ? 'Send' : 'Next'}
        </button>
      </div>
    </form>
  )
}
function QuestionInput({
  asked: { question, field },
  answers,
  answer,
  wrong,
}: {
  readonly asked: Asked
  readonly answers: Answers
  readonly answer: (value: Answers[string]) => void
  readonly wrong: string | undefined
}): ReactNode {
  const label = question.label || field.name,
    said = question.required ? `${label}, needed` : label,
    value = answers[field.id] ?? undefined
  return (
    <div className="at-question" data-wrong={wrong !== undefined}>
      <span className="at-question-label">
        {label}
        {question.required ? <span aria-hidden="true"> *</span> : null}
      </span>
      {question.help === undefined || question.help === '' ? null : <span className="ao-quiet">{question.help}</span>}
      {question.look === 'buttons' && hasOptions(field) ? (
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
          {wrong}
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
