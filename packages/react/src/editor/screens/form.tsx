import {
  atLeast,
  type Field,
  type Form,
  fieldsOf,
  isRefusal,
  isWorkedOut,
  openForm,
  type Rule,
  submission,
  type Table,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import type { Act } from '../../cells/input.tsx'
import { IconPress, Press } from '../../controls/press.tsx'
import type { BaseHost, BaseView } from '../../host.ts'
import { RuleRow } from '../dialogs/rules.tsx'
import { testsFor } from '../fields.ts'
import { FormPage } from '../form-page.tsx'

type Question = Form['questions'][number]
export function FormScreen({
  host,
  act,
  now: { base, role },
  form,
}: {
  readonly host: BaseHost
  readonly act: Act
  readonly now: BaseView
  readonly form: Form
}): ReactNode {
  const [copied, setCopied] = useState(false)
  const table = base.tables[form.table],
    mayEdit = atLeast(role, 'editor'),
    address = host.formAddress?.(form.id)
  if (table === undefined) return <p className="ao-empty">The table of this form is gone.</p>
  const change = (parts: Partial<Form>, says = 'Change a form') =>
    act([{ edit: 'changeForm', form: form.id, ...parts }], says)
  const setQuestion = (at: number, next: Question) =>
    change({ questions: form.questions.map((one, index) => (index === at ? next : one)) })
  // The preview works on a form that is closed as well.
  const preview = openForm({ ...base, forms: { [form.id]: { ...form, open: true } } }, form.id)
  const unasked = fieldsOf(table).filter(
    (field) =>
      !isWorkedOut(field) && field.kind !== 'link' && !form.questions.some((question) => question.field === field.id),
  )
  return (
    <div className="at-split">
      {!mayEdit ? null : (
        <div className="at-builder">
          <section className="ao-panel-part">
            <div className="ao-row">
              <span className="ao-said" data-kind={form.open ? 'good' : undefined}>
                {form.open ? 'Open to anyone with the link' : 'Closed'}
              </span>
              <Press
                says={form.open ? 'Close form' : 'Open form'}
                look={form.open ? 'plain' : 'main'}
                onPress={() => change({ open: !form.open }, form.open ? 'Close a form' : 'Open a form')}
              />
            </div>
            {!form.open || address === undefined ? null : (
              <div className="ao-row">
                <input
                  className="ao-input at-grow"
                  readOnly
                  aria-label="Address of the form"
                  value={address}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <Press
                  look="plain"
                  says={copied ? 'Copied' : 'Copy'}
                  onPress={() =>
                    void navigator.clipboard.writeText(address).then(
                      () => setCopied(true),
                      () => undefined,
                    )
                  }
                />
              </div>
            )}
            <p className="ao-quiet">Every answer becomes a record in {table.name}.</p>
            <Text says="Title" value={form.name} save={(name) => name !== '' && change({ name })} />
            <Text says="Introduction" value={form.intro} rows={2} save={(intro) => change({ intro })} />
            <Text says="Shown after sending" value={form.thanks} rows={2} save={(thanks) => change({ thanks })} />
          </section>
          <section className="ao-panel-part">
            <h3 className="ao-panel-title">Questions</h3>
            {form.questions.map((question, at) => {
              const field = table.fields[question.field]
              return field === undefined ? null : (
                <QuestionEditor
                  key={question.field}
                  table={table}
                  field={field}
                  question={question}
                  before={form.questions.slice(0, at).flatMap((one) => table.fields[one.field] ?? [])}
                  change={(next) => setQuestion(at, next)}
                  remove={() =>
                    change({
                      questions: form.questions
                        .filter((one) => one !== question)
                        .map((one) => without(one, question.field)),
                    })
                  }
                  up={
                    at === 0
                      ? undefined
                      : () => {
                          const next = [...form.questions]
                          next.splice(at - 1, 0, ...next.splice(at, 1))
                          // A question can only depend on one that comes before it.
                          change({
                            questions: next.map((one, index) =>
                              index === at - 1 && one.when?.field === next[at]?.field
                                ? without(one, one.when?.field)
                                : one,
                            ),
                          })
                        }
                  }
                />
              )
            })}
            {unasked.length === 0 ? null : (
              <select
                className="ao-input"
                aria-label="Add a question"
                value=""
                onChange={(event) =>
                  change({ questions: [...form.questions, { field: event.currentTarget.value, required: false }] })
                }
              >
                <option value="">Add a question for…</option>
                {unasked.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            )}
          </section>
        </div>
      )}
      <div className="at-scroll at-preview">
        {isRefusal(preview) ? null : (
          <FormPage
            key={form.id}
            open={preview}
            send={async (answers) => {
              if (!mayEdit) return 'You can only look at this base'
              const edit = submission(preview, answers)
              return isRefusal(edit) ? edit.message : host.edit([edit], `Form: ${form.name}`)?.message
            }}
          />
        )}
      </div>
    </div>
  )
}
function without({ when, ...question }: Question, field: string | undefined): Question {
  return when === undefined || when.field === field ? question : { ...question, when }
}
function QuestionEditor({
  table,
  field,
  question,
  before,
  change,
  remove,
  up,
}: {
  readonly table: Table
  readonly field: Field
  readonly question: Question
  readonly before: readonly Field[]
  readonly change: (question: Question) => void
  readonly remove: () => void
  readonly up: (() => void) | undefined
}): ReactNode {
  const { when, ...plain } = question,
    [first] = before
  return (
    <div className="ao-thread">
      <div className="ao-row">
        <b className="at-cut">{field.name}</b>
        <IconPress icon="up" says="Move up" off={up === undefined} onPress={() => up?.()} />
        <IconPress icon="close" says="Remove the question" onPress={remove} />
      </div>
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
      {when !== undefined ? (
        <div className="ao-field">
          Ask only when
          <RuleRow
            table={table}
            fields={before}
            rule={when}
            change={(next: Rule) => change({ ...plain, when: next })}
            remove={() => change(plain)}
          />
        </div>
      ) : first === undefined ? null : (
        <div>
          <Press
            says="Ask only when…"
            onPress={() =>
              change({
                ...plain,
                when: {
                  field: first.id,
                  test: testsFor(first)[0] ?? 'is',
                  ...(first.kind === 'checkbox' ? { value: true } : {}),
                },
              })
            }
          />
        </div>
      )}
    </div>
  )
}
export function Text({
  says,
  value,
  save,
  rows,
  placeholder,
}: {
  readonly says: string
  readonly value: string
  readonly save: (text: string) => unknown
  readonly rows?: number
  readonly placeholder?: string
}): ReactNode {
  const shared = {
    className: 'ao-input',
    placeholder,
    defaultValue: value,
    onBlur: (event: { currentTarget: { value: string } }) => {
      const next = event.currentTarget.value.trim()
      if (next !== value) save(next)
    },
  }
  return (
    <label className="ao-field">
      {says}
      {rows === undefined ? <input key={value} {...shared} /> : <textarea key={value} rows={rows} {...shared} />}
    </label>
  )
}
