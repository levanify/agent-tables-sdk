import { type Answers, asked, isRefusal, type OpenForm, submission } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { ValueInput } from '../cells/input.tsx'

/** A form as people outside fill it in. `send` gives the message to show if it did not work. */
export function FormPage({
  open,
  send,
}: {
  readonly open: OpenForm
  readonly send: (answers: Answers) => Promise<string | undefined>
}): ReactNode {
  const [answers, setAnswers] = useState<Answers>({}),
    [state, setState] = useState<'filling' | 'sending' | 'sent'>('filling'),
    [isChecked, check] = useState(false),
    [problem, setProblem] = useState<string>()
  const { form } = open,
    { questions, wrong } = asked(open, answers)
  if (state === 'sent')
    return (
      <div className="ao at-form" role="status">
        <h1>{form.name}</h1>
        <p>{form.thanks}</p>
        <button
          type="button"
          className="ao-press"
          data-look="plain"
          onClick={() => {
            setAnswers({})
            check(false)
            setState('filling')
          }}
        >
          Send another
        </button>
      </div>
    )
  const finish = async () => {
    check(true)
    setProblem(undefined)
    if (Object.keys(wrong).length > 0) return setProblem('Some answers need another look')
    const ready = submission(open, answers)
    if (isRefusal(ready)) return setProblem(ready.message)
    setState('sending')
    const message = await send(answers)
    setState(message === undefined ? 'sent' : 'filling')
    return setProblem(message)
  }
  return (
    <form
      className="ao at-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void finish()
      }}
    >
      <h1>{form.name}</h1>
      {form.intro === '' ? null : <p>{form.intro}</p>}
      {questions.map(({ question, field }) => {
        const label = question.label || field.name,
          said = isChecked ? wrong[field.id] : undefined
        return (
          <div key={field.id} className="at-question" data-wrong={said !== undefined}>
            <span className="at-question-label">
              {label}
              {question.required ? <span aria-hidden="true"> *</span> : null}
            </span>
            {question.help === undefined || question.help === '' ? null : (
              <span className="ao-quiet">{question.help}</span>
            )}
            <ValueInput
              field={field}
              value={(answers[field.id] ?? undefined) as string | undefined}
              label={question.required ? `${label}, needed` : label}
              isLive
              save={(value) => setAnswers({ ...answers, [field.id]: value })}
            />
            {said === undefined ? null : (
              <span className="ao-wrong" role="alert">
                {said}
              </span>
            )}
          </div>
        )
      })}
      {problem === undefined ? null : (
        <p className="ao-wrong" role="alert">
          {problem}
        </p>
      )}
      <div>
        <button type="submit" className="ao-press" data-look="main" disabled={state === 'sending'}>
          Send
        </button>
      </div>
    </form>
  )
}
