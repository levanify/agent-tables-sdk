import {
  type Base,
  type ButtonWidget,
  canAsk,
  canFill,
  colors,
  type Dashboard,
  type Deed,
  type Field,
  fieldsOf,
  inOrder,
  isWorkedOut,
  type ReviewWidget,
  type Table,
  type Value,
} from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { DraftValue } from '../../cells/draft.tsx'
import { ValueInput } from '../../cells/input.tsx'
import { IconPress, Press } from '../../controls/press.tsx'
import { colorNames } from '../../words/names.ts'
import { say } from '../../words/say.ts'
import { Choose, ChooseField } from './chart-fields.tsx'
import type { Draft, FieldDraft, SetPart } from './widget-draft.ts'

export function Colors({
  says,
  value,
  change,
}: {
  readonly says: string
  readonly value: string | undefined
  readonly change: (color: (typeof colors)[number] | undefined) => void
}): ReactNode {
  return (
    <div className="ao-field" role="group" aria-label={says}>
      {says}
      <span className="at-covers">
        {colors.map((color) => (
          <button
            key={color}
            type="button"
            className="ao-colour"
            data-color={color}
            title={colorNames()[color]}
            aria-label={colorNames()[color]}
            aria-pressed={value === color}
            onClick={() => change(value === color ? undefined : color)}
          />
        ))}
      </span>
    </div>
  )
}
interface Parts {
  readonly base: Base
  readonly table: Table
  readonly draft: Draft
  readonly set: SetPart
}
type Written = Readonly<Record<string, Value>>

/** Values that a page keeps to write later. A date can be the day it happens, and a person whoever does it. */
function WrittenValues({
  base,
  table,
  values,
  change,
}: {
  readonly base: Base
  readonly table: Table
  readonly values: Written
  readonly change: (values: Written) => void
}): ReactNode {
  const fields = fieldsOf(table).filter(canFill)
  const inputFor = (field: Field) => {
    const value = values[field.id],
      put = (next: unknown) =>
        change({ ...values, [field.id]: (next ?? (field.kind === 'checkbox' ? false : '')) as Value })
    if (field.kind === 'date')
      return (
        <ValueInput
          field={{ id: field.id, name: field.name, order: 0, kind: 'text' }}
          label={say('{name}, a date or {examples}', { name: field.name, examples: 'today, today+7' })}
          value={value}
          save={put}
          isLive
        />
      )
    const isMe = field.kind === 'person' && Array.isArray(value) && value[0] === 'me'
    return (
      <span className="at-written">
        {field.kind !== 'person' ? null : (
          <label className="at-tick">
            <input type="checkbox" checked={isMe} onChange={() => put(isMe ? [] : ['me'])} />
            {say('Whoever presses it')}
          </label>
        )}
        {isMe ? null : <DraftValue base={base} table={table} field={field} value={value as string} save={put} />}
      </span>
    )
  }
  return (
    <>
      {fields
        .filter(({ id }) => id in values)
        .map((field) => (
          <div key={field.id} className="at-draft">
            <span className="at-cut">{field.name}</span>
            {inputFor(field)}
            <IconPress
              icon="close"
              says={say('Leave out {name}', { name: field.name })}
              onPress={() => change(Object.fromEntries(Object.entries(values).filter(([id]) => id !== field.id)))}
            />
          </div>
        ))}
      {fields.every(({ id }) => id in values) ? null : (
        <select
          className="ao-input"
          aria-label={say('Set a field of {name}', { name: table.name })}
          value=""
          onChange={(event) => {
            const field = table.fields[event.currentTarget.value]
            if (field !== undefined)
              change({
                ...values,
                [field.id]: field.kind === 'checkbox' ? true : field.kind === 'date' ? 'today' : '',
              })
          }}
        >
          <option value="">{say('Set a field')}</option>
          {fields
            .filter(({ id }) => !(id in values))
            .map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
        </select>
      )}
      {fields.some(({ id, kind }) => id in values && kind === 'date') ? (
        <span className="ao-quiet">{say('A date such as 2026-01-31, or today, today+7')}</span>
      ) : null}
    </>
  )
}

const mostAtFirst = 8
/** The fields that a widget starts with, as the engine chooses them when nobody does. */
export function firstFields(table: Table, kind: Draft['kind']): readonly FieldDraft[] {
  const all = fieldsOf(table)
  if (kind === 'list') return all.slice(1, 4).map(({ id }) => ({ field: id }))
  if (kind === 'review') return all.slice(0, mostAtFirst).map(({ id }) => ({ field: id }))
  return all
    .filter(canAsk)
    .slice(0, mostAtFirst)
    .map(({ id }, at) => ({ field: id, ...(at === 0 ? { required: true } : {}) }))
}
/** Which fields are shown or asked for, in their order. */
export function Fields({ table, draft: { kind, fields }, set }: Omit<Parts, 'base'>): ReactNode {
  const shown = (fields ?? firstFields(table, kind)).filter(({ field }) => table.fields[field] !== undefined),
    free = fieldsOf(table).filter(
      (field, at) =>
        !shown.some((one) => one.field === field.id) &&
        (kind === 'form' ? !isWorkedOut(field) : kind !== 'list' || at > 0),
    )
  const put = (at: number, next: FieldDraft) =>
    set(
      'fields',
      shown.map((one, index) => (index === at ? next : one)),
    )
  return (
    <fieldset className="at-offers">
      <legend>{kind === 'form' ? say('Asks for') : say('Fields shown')}</legend>
      {shown.map((one, at) => {
        const field = table.fields[one.field]
        if (field === undefined) return null
        const { label: _label, ...unnamed } = one
        return (
          <div key={one.field} className="at-chosen-field">
            {kind === 'form' ? (
              <input
                className="ao-input"
                aria-label={say('What is asked for {name}', { name: field.name })}
                placeholder={field.name}
                maxLength={300}
                value={one.label ?? ''}
                onChange={(event) =>
                  put(at, event.currentTarget.value === '' ? unnamed : { ...unnamed, label: event.currentTarget.value })
                }
              />
            ) : (
              <span className="at-cut">{field.name}</span>
            )}
            {kind === 'form' ? (
              <label className="at-tick">
                <input
                  type="checkbox"
                  checked={one.required === true}
                  onChange={(event) => put(at, { ...one, required: event.currentTarget.checked })}
                />
                {say('Needed')}
              </label>
            ) : kind === 'review' && canFill(field) ? (
              <label className="at-tick">
                <input
                  type="checkbox"
                  checked={one.edits === true}
                  onChange={(event) => put(at, { ...one, edits: event.currentTarget.checked })}
                />
                {say('Can be changed')}
              </label>
            ) : (
              <span />
            )}
            <IconPress
              icon="up"
              says={say('Move {name} up', { name: field.name })}
              off={at === 0}
              onPress={() => set('fields', shown.toSpliced(at, 1).toSpliced(at - 1, 0, one))}
            />
            <IconPress
              icon="close"
              says={say('Leave out {name}', { name: field.name })}
              onPress={() => set('fields', shown.toSpliced(at, 1))}
            />
          </div>
        )
      })}
      {free.length === 0 ? null : (
        <select
          className="ao-input"
          aria-label={say('Add a field')}
          value=""
          onChange={(event) => set('fields', [...shown, { field: event.currentTarget.value }])}
        >
          <option value="">{say('Add a field')}</option>
          {free.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      )}
    </fieldset>
  )
}
export function SortPart({ table, draft: { sorts = [] }, set }: Omit<Parts, 'base'>): ReactNode {
  const [first, ...rest] = sorts
  return (
    <div className="ao-pair">
      <ChooseField
        says={say('Sorted by')}
        table={table}
        value={first?.field}
        none={say('The order of the table')}
        fits={() => true}
        change={(field) => set('sorts', field === undefined ? [] : [{ field, down: first?.down ?? false }])}
      />
      {first === undefined ? null : (
        <Choose
          says={say('Direction')}
          value={first.down ? 'down' : 'up'}
          options={[
            ['up', say('Up: A to Z, small to large')],
            ['down', say('Down: Z to A, large to small')],
          ]}
          change={(next) => set('sorts', [{ field: first.field, down: next === 'down' }, ...rest])}
        />
      )}
    </div>
  )
}

type Buttons = NonNullable<ReviewWidget['buttons']>
export function ReviewParts({ base, table, draft, set }: Parts): ReactNode {
  const { buttons = [], comments = false } = draft
  const put = (at: number, next: Buttons[number]) => set('buttons', buttons.with(at, next))
  return (
    <>
      <Fields table={table} draft={draft} set={set} />
      <fieldset className="at-offers">
        <legend>{say('Buttons')}</legend>
        {buttons.map((one, at) => {
          const { color, ...plain } = one
          return (
            <div key={at} className="at-button-draft">
              <div className="ao-row">
                <input
                  className="ao-input at-grow"
                  aria-label={say('What button {at} says', { at: at + 1 })}
                  maxLength={60}
                  value={one.label}
                  onChange={(event) => put(at, { ...one, label: event.currentTarget.value })}
                />
                <IconPress
                  icon="bin"
                  says={say('Remove the button {label}', { label: one.label })}
                  onPress={() => set('buttons', buttons.toSpliced(at, 1))}
                />
              </div>
              <Colors
                says={say('Color')}
                value={color}
                change={(next) => put(at, next === undefined ? plain : { ...plain, color: next })}
              />
              <WrittenValues
                base={base}
                table={table}
                values={one.values}
                change={(values) => put(at, { ...one, values })}
              />
            </div>
          )
        })}
        {buttons.length >= 10 ? null : (
          <div>
            <Press
              icon="plus"
              says={say('Add a button')}
              onPress={() =>
                set('buttons', [...buttons, { label: ['Approve', 'Reject'][buttons.length] ?? '', values: {} }])
              }
            />
          </div>
        )}
        <span className="ao-quiet">
          {say('Each sets fields of the chosen record. If that takes the record off the list, the next one comes up.')}
        </span>
      </fieldset>
      <SortPart table={table} draft={draft} set={set} />
      <label className="at-tick">
        <input type="checkbox" checked={comments} onChange={(event) => set('comments', event.currentTarget.checked)} />
        {say('Show the comments of the record')}
      </label>
    </>
  )
}
export function FormParts({ base, table, draft, set }: Parts): ReactNode {
  const { button = '', values = {} } = draft
  return (
    <>
      <Fields table={table} draft={draft} set={set} />
      <div className="ao-field">
        {say('What every record gets besides')}
        <WrittenValues base={base} table={table} values={values} change={(next) => set('values', next)} />
      </div>
      <label className="ao-field">
        {say('What its button says')}
        <input
          className="ao-input"
          maxLength={60}
          placeholder={say('Add')}
          value={button}
          onChange={(event) => set('button', event.currentTarget.value)}
        />
      </label>
    </>
  )
}
const deeds: Readonly<Record<Deed['kind'], { readonly says: () => string; readonly fresh: Deed }>> = {
  run: { says: () => say('Runs a workflow'), fresh: { kind: 'run', workflow: '' } },
  page: { says: () => say('Opens another page'), fresh: { kind: 'page', page: '' } },
  open: { says: () => say('Opens an address'), fresh: { kind: 'open', address: '' } },
  add: { says: () => say('Adds a record'), fresh: { kind: 'add', table: '', values: {} } },
}
export function ButtonParts({
  base,
  page,
  draft: { does },
  set,
}: Omit<Parts, 'table'> & { readonly page: Dashboard }): ReactNode {
  const put = (next: ButtonWidget['does']) => set('does', next),
    named = (all: readonly { readonly id: string; readonly name: string }[]) =>
      all.map(({ id, name }) => [id, name] as const),
    byHand = inOrder(base.workflows).filter(({ when }) => when === 'pressed'),
    table = does?.kind === 'add' ? base.tables[does.table] : undefined
  return (
    <>
      <div className="ao-pair">
        <Choose
          says={say('What it does')}
          value={does?.kind}
          options={(Object.keys(deeds) as Deed['kind'][]).map((kind) => [kind, deeds[kind].says()])}
          change={(kind) => kind !== undefined && put(deeds[kind as Deed['kind']].fresh)}
        />
        {does?.kind === 'run' ? (
          <Choose
            says={byHand.length === 0 ? say('Workflow (none is run by hand yet)') : say('Workflow')}
            value={does.workflow || undefined}
            options={named(byHand)}
            change={(workflow) => put({ kind: 'run', workflow: workflow ?? '' })}
          />
        ) : does?.kind === 'page' ? (
          <Choose
            says={say('Page')}
            value={does.page || undefined}
            options={named(inOrder(base.dashboards).filter(({ id }) => id !== page.id))}
            change={(next) => put({ kind: 'page', page: next ?? '' })}
          />
        ) : does?.kind === 'add' ? (
          <Choose
            says={say('To the table')}
            value={does.table || undefined}
            options={named(inOrder(base.tables))}
            change={(next) => put({ kind: 'add', table: next ?? '', values: {} })}
          />
        ) : does?.kind === 'open' ? (
          <label className="ao-field">
            {say('Address')}
            <input
              className="ao-input"
              type="url"
              placeholder="https://"
              maxLength={2_000}
              value={does.address}
              onChange={(event) => put({ kind: 'open', address: event.currentTarget.value })}
            />
          </label>
        ) : null}
      </div>
      {does?.kind !== 'add' || table === undefined ? null : (
        <div className="ao-field">
          {say('What the record gets')}
          <WrittenValues base={base} table={table} values={does.values} change={(values) => put({ ...does, values })} />
        </div>
      )}
    </>
  )
}
/** Which review of the page a widget follows, and by which link. */
export function FollowPart({
  base,
  page,
  table,
  draft,
  set,
}: {
  readonly base: Base
  readonly page: Dashboard
  /** The table it shows or adds to. */
  readonly table: Table | undefined
  readonly draft: Draft
  readonly set: SetPart
}): ReactNode {
  const { id, kind, does, follows } = draft,
    adds = kind === 'form' || does?.kind === 'add',
    worksOn = kind === 'button' && does?.kind === 'run' ? base.workflows[does.workflow]?.table : undefined
  const options = page.widgets.flatMap((one): (readonly [string, string])[] => {
    if (one.kind !== 'review' || one.id === id) return []
    const name = one.title || say('the review'),
      isSame = worksOn === one.table || (table?.id === one.table && !adds)
    const links =
      table === undefined ? [] : fieldsOf(table).filter((field) => field.kind === 'link' && field.table === one.table)
    return [
      ...(isSame ? [[one.id, say('The record chosen in {name}', { name })] as const] : []),
      ...links.map(
        (link) =>
          [
            `${one.id}/${link.id}`,
            say('What “{field}” links to the one in {review}', { field: link.name, review: name }),
          ] as const,
      ),
    ]
  })
  if (options.length === 0) return null
  return (
    <Choose
      says={adds ? say('Linked to') : worksOn === undefined ? say('Shows only') : say('Runs for')}
      value={
        follows === undefined
          ? undefined
          : [follows.widget, ...(follows.link === undefined ? [] : [follows.link])].join('/')
      }
      none={adds ? say('Nothing') : worksOn === undefined ? say('Everything') : say('No record')}
      options={options}
      change={(next) => {
        const [widget = '', link] = next?.split('/') ?? []
        set('follows', next === undefined ? undefined : { widget, ...(link === undefined ? {} : { link }) })
      }}
    />
  )
}
