import {
  canAsk,
  colors,
  type Field,
  type Form,
  fieldsOf,
  findOffered,
  isRefusal,
  isSection,
  mended,
  openForm,
  submission,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { mayBuildIn } from '../../cells/base-now.ts'
import type { Act } from '../../cells/input.tsx'
import { Confirm } from '../../controls/dialog.tsx'
import { Press } from '../../controls/press.tsx'
import type { BaseHost, BaseView } from '../../host.ts'
import { heldHere } from '../../local-file.ts'
import { colorNames } from '../../words/names.ts'
import { say } from '../../words/say.ts'
import { FormPage } from '../form-page.tsx'
import { CopyPress, EmbedPress, FormPassword } from './form-sharing.tsx'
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
  const [linking, setLinking] = useState<Field>()
  const table = base.tables[form.table],
    mayEdit = mayBuildIn({ role, limited }),
    address = host.formAddress?.(form.id),
    embedAddress = host.embedAddress?.(form.id)
  if (table === undefined) return <p className="ao-empty">{say('The table of this form is gone.')}</p>
  const change = (parts: Parts, says = 'Change a form') => act([{ edit: 'changeForm', form: form.id, ...parts }], says)
  // Moving or removing a question can leave a condition behind that no longer holds.
  const setItems = (items: readonly Item[]) => change({ questions: mended(base, form.table, items) })
  const items = mended(base, form.table, form.questions)
  // The preview works on a form that is closed as well.
  const preview = openForm({ ...base, forms: { [form.id]: { ...form, open: true } } }, form.id)
  const unasked = fieldsOf(table).filter(
    (field) => canAsk(field) && !items.some((item) => !isSection(item) && item.field === field.id),
  )
  const ask = (field: Field) =>
    setItems([
      ...items,
      {
        field: field.id,
        required: false,
        ...(field.kind === 'files' ? { takes: 'any' } : field.kind === 'link' ? { names: true } : {}),
      },
    ])
  const isOver = form.closes !== undefined && Date.parse(form.closes) <= Date.now()
  return (
    <div className="at-split">
      {!mayEdit ? null : (
        <div className="at-builder">
          <section className="ao-panel-part">
            <div className="ao-row">
              <span className="ao-said" data-kind={form.open ? (isOver ? 'warn' : 'good') : undefined}>
                {!form.open
                  ? say('Closed')
                  : isOver
                    ? say('Past its closing date')
                    : say('Open to anyone with the link')}
              </span>
              <Press
                says={form.open ? say('Close form') : say('Open form')}
                look={form.open ? 'plain' : 'main'}
                onPress={() => change({ open: !form.open }, form.open ? 'Close a form' : 'Open a form')}
              />
            </div>
            {!form.open || address === undefined ? null : (
              <div className="ao-row">
                <input
                  className="ao-input at-grow"
                  readOnly
                  aria-label={say('Address of the form')}
                  value={address}
                  onFocus={(event) => event.currentTarget.select()}
                />
                <CopyPress text={address} />
              </div>
            )}
            {!form.open || embedAddress === undefined ? null : (
              <div>
                <EmbedPress address={embedAddress} name={form.name} />
              </div>
            )}
            {host.formPasswords === undefined || host.setFormPassword === undefined ? null : (
              <FormPassword form={form} load={host.formPasswords} save={host.setFormPassword} />
            )}
            <p className="ao-quiet">{say('Every answer becomes a record in {name}.', { name: table.name })}</p>
            <Text says={say('Title')} value={form.name} save={(name) => name !== '' && change({ name })} />
            <Text says={say('Introduction')} value={form.intro} rows={2} save={(intro) => change({ intro })} />
            <label className="at-tick">
              <input
                type="checkbox"
                checked={form.keeps === true}
                onChange={(event) => change({ keeps: event.currentTarget.checked })}
              />
              {say('Offer to save unfinished answers in the browser')}
            </label>
            <div className="ao-field" role="group" aria-label={say('Color of the top')}>
              {say('Color of the top')}
              <span className="at-covers">
                {colors.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className="ao-colour"
                    data-color={color}
                    title={colorNames()[color]}
                    aria-label={colorNames()[color]}
                    aria-pressed={form.cover === color}
                    onClick={() => change({ cover: form.cover === color ? null : color })}
                  />
                ))}
              </span>
            </div>
          </section>
          <section className="ao-panel-part">
            <h3 className="ao-panel-title">{say('Questions')}</h3>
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
              // Nothing can depend on a link, whose records are not known where the form is filled in.
              const before = items.slice(0, at).flatMap((one) => {
                const field = isSection(one) ? undefined : table.fields[one.field]
                return field === undefined || field.kind === 'link' ? [] : [field]
              })
              if (isSection(item))
                return (
                  <SectionEditor
                    key={`section ${at}`}
                    base={base}
                    table={table}
                    section={item}
                    before={before}
                    change={set}
                    {...shared}
                  />
                )
              return field === undefined ? null : (
                <QuestionEditor
                  key={item.field}
                  base={base}
                  table={table}
                  field={field}
                  question={item}
                  before={before}
                  change={set}
                  {...shared}
                />
              )
            })}
            {unasked.length === 0 ? null : (
              <select
                className="ao-input"
                aria-label={say('Add a question')}
                value=""
                onChange={(event) => {
                  const field = table.fields[event.currentTarget.value]
                  if (field?.kind === 'link') setLinking(field)
                  else if (field !== undefined) ask(field)
                }}
              >
                <option value="">{say('Add a question for…')}</option>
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
                says={say('Add a section')}
                onPress={() => setItems([...items, { heading: 'New section', text: '', page: false }])}
              />
            </div>
            {address === undefined ? null : (
              <p className="ao-quiet">
                {say('The address can bring answers along, by the name of a field:')}{' '}
                <code>
                  {`${address.includes('?') ? '&' : '?'}prefill_${encodeURIComponent(anExample(table.fields, items))}=…`}
                </code>
              </p>
            )}
          </section>
          <section className="ao-panel-part">
            <h3 className="ao-panel-title">{say('After sending')}</h3>
            <Text
              says={say('Shown after sending')}
              value={form.thanks}
              rows={2}
              save={(thanks) => change({ thanks })}
            />
            <label className="at-tick">
              <input
                type="checkbox"
                checked={form.again !== false}
                onChange={(event) => change({ again: event.currentTarget.checked })}
              />
              {say('Offer to send another answer')}
            </label>
            <Text
              says={say('Then go to')}
              value={form.next ?? ''}
              placeholder="https://"
              save={(next) => change({ next: next === '' ? null : next })}
            />
            {form.next === undefined ? null : (
              <p className="ao-said" data-kind="warn">
                {say('After sending, people leave for {host}: {address}', {
                  host: new URL(form.next).host,
                  address: form.next,
                })}
              </p>
            )}
          </section>
          <section className="ao-panel-part">
            <h3 className="ao-panel-title">{say('When it ends')}</h3>
            <label className="ao-field">
              {say('Closes at')}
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
              says={say('Most answers it takes')}
              value={form.limit === undefined ? '' : String(form.limit)}
              placeholder={say('No limit')}
              save={(limit) => change({ limit: limit === '' ? null : Number(limit) })}
            />
          </section>
        </div>
      )}
      <div className="at-scroll at-preview">
        <p className="ao-quiet at-preview-said">{say('Preview. Nothing you send here is saved.')}</p>
        {isRefusal(preview) ? null : (
          <FormPage
            key={form.id}
            open={preview}
            send={async (answers) => {
              const edit = submission(preview, answers)
              return isRefusal(edit) ? edit.message : undefined
            }}
            addFile={async (_, file) => {
              const here = await heldHere(file)
              return isRefusal(here) ? here : here.held
            }}
            findRecords={async (field, search) => findOffered(base, form, field, search)}
          />
        )}
      </div>
      {linking?.kind !== 'link' ? null : (
        <Confirm
          title={say('Ask for {name}?', { name: linking.name })}
          says={say(
            'Anyone with the link to this form will be able to search the names of the records in {name} that this field offers. They see nothing else of them.',
            { name: base.tables[linking.table]?.name ?? say('the other table') },
          )}
          doneSays={say('Show the names')}
          close={() => setLinking(undefined)}
          done={() => ask(linking)}
        />
      )}
    </div>
  )
}
/** The name of the first field that is asked, as an example. */
const anExample = (fields: Readonly<Record<string, { readonly name: string }>>, items: readonly Item[]): string =>
  items.flatMap((item) => (isSection(item) ? [] : (fields[item.field]?.name ?? [])))[0] ?? say('Name')
/** A moment as the box for a date and time has it: where the person is, to the minute. */
function localTime(moment: string): string {
  const date = new Date(moment)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
