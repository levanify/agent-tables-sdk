import {
  canAsk,
  colors,
  type Form,
  fieldsOf,
  isRefusal,
  isSection,
  mended,
  openForm,
  submission,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { mayBuildIn } from '../../cells/base-now.ts'
import type { Act } from '../../cells/input.tsx'
import { Press } from '../../controls/press.tsx'
import type { BaseHost, BaseView } from '../../host.ts'
import { FormPage } from '../form-page.tsx'
import { QuestionEditor, SectionEditor } from './question.tsx'
import { Text } from './text.tsx'

export { Text }

type Item = Form['questions'][number]
/** Settings are taken away with null. */
type Parts = { readonly [Part in keyof Form]?: Form[Part] | null | undefined }
export function FormScreen({
  host,
  act,
  now: { base, role, limited },
  form,
}: {
  readonly host: BaseHost
  readonly act: Act
  readonly now: BaseView
  readonly form: Form
}): ReactNode {
  const [copied, setCopied] = useState(false)
  const table = base.tables[form.table],
    mayEdit = mayBuildIn({ role, limited }),
    address = host.formAddress?.(form.id)
  if (table === undefined) return <p className="ao-empty">The table of this form is gone.</p>
  const change = (parts: Parts, says = 'Change a form') => act([{ edit: 'changeForm', form: form.id, ...parts }], says)
  // Moving or removing a question can leave a condition behind that no longer holds.
  const setItems = (items: readonly Item[]) => change({ questions: mended(base, form.table, items) })
  const items = mended(base, form.table, form.questions)
  // The preview works on a form that is closed as well.
  const preview = openForm({ ...base, forms: { [form.id]: { ...form, open: true } } }, form.id)
  const unasked = fieldsOf(table).filter(
    (field) => canAsk(field) && !items.some((item) => !isSection(item) && item.field === field.id),
  )
  const isOver = form.closes !== undefined && Date.parse(form.closes) <= Date.now()
  return (
    <div className="at-split">
      {!mayEdit ? null : (
        <div className="at-builder">
          <section className="ao-panel-part">
            <div className="ao-row">
              <span className="ao-said" data-kind={form.open ? (isOver ? 'warn' : 'good') : undefined}>
                {!form.open ? 'Closed' : isOver ? 'Past its closing date' : 'Open to anyone with the link'}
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
            <div className="ao-field" role="group" aria-label="Color of the top">
              Color of the top
              <span className="at-covers">
                {colors.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className="ao-colour"
                    data-color={color}
                    title={color}
                    aria-label={color}
                    aria-pressed={form.cover === color}
                    onClick={() => change({ cover: form.cover === color ? null : color })}
                  />
                ))}
              </span>
            </div>
          </section>
          <section className="ao-panel-part">
            <h3 className="ao-panel-title">Questions</h3>
            {items.map((item, at) => {
              const field = isSection(item) ? undefined : table.fields[item.field]
              const set = (next: Item) => setItems(items.map((one, index) => (index === at ? next : one)))
              const move = (to: number) => () => {
                const next = [...items]
                next.splice(to, 0, ...next.splice(at, 1))
                setItems(next)
              }
              const shared = {
                remove: () => setItems(items.filter((one) => one !== item)),
                up: at === 0 ? undefined : move(at - 1),
                down: at === items.length - 1 ? undefined : move(at + 1),
              }
              if (isSection(item))
                return <SectionEditor key={`section ${at}`} section={item} change={set} {...shared} />
              return field === undefined ? null : (
                <QuestionEditor
                  key={item.field}
                  base={base}
                  table={table}
                  field={field}
                  question={item}
                  before={items.slice(0, at).flatMap((one) => (isSection(one) ? [] : (table.fields[one.field] ?? [])))}
                  change={set}
                  {...shared}
                />
              )
            })}
            {unasked.length === 0 ? null : (
              <select
                className="ao-input"
                aria-label="Add a question"
                value=""
                onChange={(event) => setItems([...items, { field: event.currentTarget.value, required: false }])}
              >
                <option value="">Add a question for…</option>
                {unasked.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            )}
            <div>
              <Press
                icon="plus"
                says="Add a section"
                onPress={() => setItems([...items, { heading: 'New section', text: '', page: false }])}
              />
            </div>
            {address === undefined ? null : (
              <p className="ao-quiet">
                The address can bring answers along, by the name of a field:{' '}
                <code>
                  {address.includes('?') ? '&' : '?'}prefill_{encodeURIComponent(anExample(table.fields, items))}=…
                </code>
              </p>
            )}
          </section>
          <section className="ao-panel-part">
            <h3 className="ao-panel-title">After sending</h3>
            <Text says="Shown after sending" value={form.thanks} rows={2} save={(thanks) => change({ thanks })} />
            <label className="at-tick">
              <input
                type="checkbox"
                checked={form.again !== false}
                onChange={(event) => change({ again: event.currentTarget.checked })}
              />
              Offer to send another answer
            </label>
            <Text
              says="Then go to"
              value={form.next ?? ''}
              placeholder="https://"
              save={(next) => change({ next: next === '' ? null : next })}
            />
            {form.next === undefined ? null : (
              <p className="ao-said" data-kind="warn">
                After sending, people leave for {new URL(form.next).host}: {form.next}
              </p>
            )}
          </section>
          <section className="ao-panel-part">
            <h3 className="ao-panel-title">When it ends</h3>
            <label className="ao-field">
              Closes at
              <input
                key={form.closes ?? ''}
                className="ao-input"
                type="datetime-local"
                defaultValue={form.closes === undefined ? '' : localTime(form.closes)}
                onBlur={(event) => {
                  const { value } = event.currentTarget
                  if (value === (form.closes === undefined ? '' : localTime(form.closes))) return
                  change({ closes: value === '' ? null : new Date(value).toISOString() })
                }}
              />
            </label>
            <Text
              says="Most answers it takes"
              value={form.limit === undefined ? '' : String(form.limit)}
              placeholder="No limit"
              save={(limit) => change({ limit: limit === '' ? null : Number(limit) })}
            />
          </section>
        </div>
      )}
      <div className="at-scroll at-preview">
        <p className="ao-quiet at-preview-said">Preview. Nothing you send here is saved.</p>
        {isRefusal(preview) ? null : (
          <FormPage
            key={form.id}
            open={preview}
            send={async (answers) => {
              const edit = submission(preview, answers)
              return isRefusal(edit) ? edit.message : undefined
            }}
          />
        )}
      </div>
    </div>
  )
}
/** The name of the first field that is asked, as an example. */
const anExample = (fields: Readonly<Record<string, { readonly name: string }>>, items: readonly Item[]): string =>
  items.flatMap((item) => (isSection(item) ? [] : (fields[item.field]?.name ?? [])))[0] ?? 'Name'
/** A moment as the box for a date and time has it: where the person is, to the minute. */
function localTime(moment: string): string {
  const date = new Date(moment)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
