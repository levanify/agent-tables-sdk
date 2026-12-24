import {
  type Base,
  type Cell,
  canWrite,
  exactDuration,
  type Field,
  type FieldOf,
  type Json,
  nameField,
  peopleHere,
  personName,
  type Table,
} from '@agent-tables/engine'
import { type KeyboardEvent, type ReactNode, use, useState } from 'react'
import { Popup } from '../controls/popup.tsx'
import type { BaseHost } from '../host.ts'
import { newId } from '../host.ts'
import { say } from '../words/say.ts'
import { BaseNow, mayBuildIn } from './base-now.ts'
import { LocationInput } from './location.tsx'
import { Picker } from './picker.tsx'
import { ScanPress } from './scan.tsx'
import { CellShow, ratingSigns } from './show.tsx'
import { SignatureField, SignaturePad } from './signature.tsx'

export const typeOf = (field: Field): string =>
  field.kind === 'date'
    ? field.time
      ? 'datetime-local'
      : 'date'
    : field.kind === 'email'
      ? 'email'
      : field.kind === 'phone'
        ? 'tel'
        : field.kind === 'url'
          ? 'url'
          : 'text'
/** What stands in the box while somebody types. */
export const typed = (field: Field, value: Cell): string =>
  value === undefined
    ? ''
    : field.kind === 'number' && field.format === 'percent' && typeof value === 'number'
      ? `${Number.parseFloat((value * 100).toPrecision(12))}%`
      : field.kind === 'duration' && typeof value === 'number'
        ? exactDuration(value)
        : String(value)

export function Stars({
  field: { most = 5, icon = 'star' },
  value,
  label,
  pick,
}: {
  readonly field: FieldOf<'rating'>
  readonly value: Cell
  readonly label: string
  readonly pick: (stars: number) => void
}): ReactNode {
  return (
    <span className="at-stars" role="group" aria-label={label}>
      {Array.from({ length: most }, (_, at) => at + 1).map((star) => (
        <button
          key={star}
          type="button"
          aria-label={say('{at} of {count}', { at: star, count: most })}
          aria-pressed={Number(value ?? 0) >= star}
          onClick={() => pick(value === star ? 0 : star)}
        >
          {ratingSigns[icon]}
        </button>
      ))}
    </span>
  )
}
const blurOnEnter = (event: KeyboardEvent<HTMLElement>): void => {
  if (event.key === 'Enter' && !(event.target instanceof HTMLTextAreaElement)) {
    event.preventDefault()
    event.currentTarget.blur()
  }
}
/** One value outside the grid: in a form, a rule or a workflow. It calls `save` when the person is done with it. */
export function ValueInput({
  field,
  value,
  save,
  label = field.name,
  isLive = false,
}: {
  readonly field: Field
  readonly value: Cell
  readonly save: (value: Json) => void
  readonly label?: string
  /** Saves on every key, for dialogs that keep a draft. */
  readonly isLive?: boolean
}): ReactNode {
  switch (field.kind) {
    case 'checkbox':
      return (
        <input
          type="checkbox"
          aria-label={label}
          checked={value === true}
          onChange={(event) => save(event.currentTarget.checked)}
        />
      )
    case 'rating':
      return <Stars field={field} value={value} label={label} pick={save} />
    case 'person':
      return <PeopleInput field={field} value={value} label={label} save={save} />
    case 'choice':
      return (
        <select
          className="ao-input"
          aria-label={label}
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => save(event.currentTarget.value)}
        >
          <option value="" />
          {field.options.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      )
    case 'choices': {
      const chosen: readonly string[] = Array.isArray(value) ? value : []
      return (
        <span className="at-ticks" role="group" aria-label={label}>
          {field.options.map(({ id, name }) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={chosen.includes(id)}
                onChange={(event) =>
                  save(event.currentTarget.checked ? [...chosen, id] : chosen.filter((one) => one !== id))
                }
              />
              {name}
            </label>
          ))}
        </span>
      )
    }
    case 'files':
      return <span className="ao-quiet">{say('Files are added in the record itself')}</span>
    case 'location':
      return <LocationInput field={field} value={value} save={save} label={label} isLive={isLive} />
    case 'signature':
      return isLive ? (
        <SignaturePad value={value} label={label} save={save} />
      ) : (
        <SignatureField field={field} value={value} save={save} />
      )
    default: {
      const shared = {
        className: 'ao-input',
        'aria-label': label,
        ...(isLive
          ? {
              value: String(value ?? ''),
              onChange: (event: { currentTarget: { value: string } }) => save(event.currentTarget.value),
            }
          : {
              key: typed(field, value),
              defaultValue: typed(field, value),
              onBlur: (event: { currentTarget: { value: string } }) => {
                if (event.currentTarget.value !== typed(field, value)) save(event.currentTarget.value)
              },
              onKeyDown: blurOnEnter,
            }),
      }
      const { key, ...rest } = shared as typeof shared & { key?: string }
      if (field.kind === 'long') return <textarea key={key} rows={4} {...rest} />
      const input = (
        <input key={key} type={typeOf(field)} inputMode={field.kind === 'number' ? 'decimal' : undefined} {...rest} />
      )
      return field.kind === 'barcode' ? (
        <span className="at-beside">
          {input}
          <ScanPress field={field} found={save} />
        </span>
      ) : (
        input
      )
    }
  }
}

function PeopleInput({
  field,
  value,
  label,
  save,
}: {
  readonly field: FieldOf<'person'>
  readonly value: Cell
  readonly label: string
  readonly save: (value: Json) => void
}): ReactNode {
  const base = use(BaseNow),
    chosen: readonly string[] = Array.isArray(value)
      ? value
      : value === undefined || value === ''
        ? []
        : [String(value)],
    here = peopleHere(base),
    // Who has left can still be taken out.
    all = [
      ...here,
      ...chosen.flatMap((id) => (here.some((one) => one.id === id) ? [] : [{ id, name: personName(base, id) }])),
    ]
  if (!field.many)
    return (
      <select
        className="ao-input"
        aria-label={label}
        value={chosen[0] ?? ''}
        onChange={(event) => save(event.currentTarget.value === '' ? [] : [event.currentTarget.value])}
      >
        <option value="" />
        {all.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    )
  return (
    <span className="at-ticks" role="group" aria-label={label}>
      {all.map(({ id, name }) => (
        <label key={id}>
          <input
            type="checkbox"
            checked={chosen.includes(id)}
            onChange={(event) =>
              save(event.currentTarget.checked ? [...chosen, id] : chosen.filter((one) => one !== id))
            }
          />
          {name}
        </label>
      ))}
    </span>
  )
}

/** Writes what somebody picked for a choice or link of one record. A new option or record comes in the same step. */
export function pickFor(host: BaseHost, act: Act, table: Table, record: string, field: Picked, value: Cell) {
  const says = say('Change {name}', { name: field.name }),
    chosen: readonly string[] = Array.isArray(value) ? value : [],
    { base, role, limited } = host.view(),
    target = field.kind === 'link' ? base.tables[field.table] : undefined,
    first = target === undefined ? undefined : nameField(target),
    mayMake =
      field.kind === 'link'
        ? target !== undefined && first !== undefined && canWrite(base, target, first, role)
        : mayBuildIn({ role, limited })
  const write = (next: Json, newOptions = false) => ({
    edit: 'setValues',
    table: table.id,
    records: [{ id: record, values: { [field.id]: next } }],
    ...(newOptions ? { newOptions } : {}),
  })
  const make = (name: string) => {
    if (field.kind !== 'link') return act([write(field.kind === 'choice' ? name : [...chosen, name], true)], says)
    const id = `r_${newId()}`
    if (first === undefined) return undefined
    return act(
      [
        { edit: 'addRecords', table: field.table, records: [{ id, values: { [first.id]: name } }] },
        write(field.single === true ? [id] : [...chosen, id]),
      ],
      says,
    )
  }
  return {
    opened: () => {
      if (field.kind === 'person') void host.loadPeople()
    },
    pick: (ids: readonly string[]) => act([write(field.kind === 'choice' ? (ids[0] ?? null) : [...ids])], says),
    ...(mayMake ? { make } : {}),
  }
}
type Picked = FieldOf<'choice' | 'choices' | 'link' | 'person'>
export type Act = (edits: Parameters<BaseHost['edit']>[0], says: string) => boolean
/** Makes edits and shows why when one is refused. */
export const actOn =
  (host: BaseHost): Act =>
  (edits, says) => {
    const refusal = host.edit(edits, says)
    // Writing what is there already is fine.
    if (refusal !== undefined && refusal.refused === 'no_change') return true
    if (refusal !== undefined) host.say(refusal.message)
    return refusal === undefined
  }

/** Chips that open the list, for the record panel. */
export function PickField({
  base,
  table,
  field,
  value,
  pick,
  make,
  opened,
}: {
  readonly base: Base
  readonly table: Table
  readonly field: Picked
  readonly value: Cell
  readonly pick: (ids: readonly string[]) => void
  /** Left out where this person cannot add options or records. */
  readonly make?: (name: string) => void
  readonly opened: () => void
}): ReactNode {
  const [isOpen, setOpen] = useState(false)
  const close = () => setOpen(false)
  return (
    <span className="at-anchor at-pick">
      <button
        type="button"
        className="ao-input"
        aria-label={say('Change {name}', { name: field.name })}
        onClick={() => {
          opened()
          setOpen(true)
        }}
      >
        {value === undefined || field.kind === 'link' ? (
          <span className="ao-quiet">{value === undefined ? say('Choose') : say('Change the links')}</span>
        ) : (
          <CellShow base={base} table={table} field={field} value={value} />
        )}
      </button>
      {isOpen ? (
        <Popup says={field.name} close={close}>
          <Picker
            base={base}
            field={field}
            value={value}
            pick={pick}
            {...(make === undefined ? {} : { make })}
            done={close}
          />
        </Popup>
      ) : null}
    </span>
  )
}
