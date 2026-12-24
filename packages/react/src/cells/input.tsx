import { type Base, type Cell, type Field, type FieldOf, type Json, nameField, type Table } from '@agent-tables/engine'
import { type KeyboardEvent, type ReactNode, useState } from 'react'
import { Popup } from '../controls/popup.tsx'
import type { BaseHost } from '../host.ts'
import { newId } from '../host.ts'
import { Picker } from './picker.tsx'
import { CellShow } from './show.tsx'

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
      : String(value)

export function Stars({
  value,
  label,
  pick,
}: {
  readonly value: Cell
  readonly label: string
  readonly pick: (stars: number) => void
}): ReactNode {
  return (
    <span className="at-stars" role="group" aria-label={label}>
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          aria-label={`${star} of 5`}
          aria-pressed={Number(value ?? 0) >= star}
          onClick={() => pick(value === star ? 0 : star)}
        >
          ★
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
      return <Stars value={value} label={label} pick={save} />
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
      return field.kind === 'long' ? (
        <textarea key={key} rows={4} {...rest} />
      ) : (
        <input key={key} type={typeOf(field)} inputMode={field.kind === 'number' ? 'decimal' : undefined} {...rest} />
      )
    }
  }
}

/** Writes what somebody picked for a choice or link of one record. A new option or record comes in the same step. */
export function pickFor(
  host: BaseHost,
  act: Act,
  table: Table,
  record: string,
  field: FieldOf<'choice' | 'choices' | 'link'>,
  value: Cell,
) {
  const says = `Change ${field.name}`,
    chosen: readonly string[] = Array.isArray(value) ? value : []
  const write = (next: Json, newOptions = false) => ({
    edit: 'setValues',
    table: table.id,
    records: [{ id: record, values: { [field.id]: next } }],
    ...(newOptions ? { newOptions } : {}),
  })
  return {
    pick: (ids: readonly string[]) => act([write(field.kind === 'choice' ? (ids[0] ?? null) : [...ids])], says),
    make: (name: string) => {
      if (field.kind !== 'link') return act([write(field.kind === 'choice' ? name : [...chosen, name], true)], says)
      const target = host.view().base.tables[field.table],
        first = target === undefined ? undefined : nameField(target),
        id = `r_${newId()}`
      if (first === undefined) return undefined
      return act(
        [
          { edit: 'addRecords', table: field.table, records: [{ id, values: { [first.id]: name } }] },
          write([...chosen, id]),
        ],
        says,
      )
    },
  }
}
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
}: {
  readonly base: Base
  readonly table: Table
  readonly field: FieldOf<'choice' | 'choices' | 'link'>
  readonly value: Cell
  readonly pick: (ids: readonly string[]) => void
  readonly make: (name: string) => void
}): ReactNode {
  const [isOpen, setOpen] = useState(false)
  const close = () => setOpen(false)
  return (
    <span className="at-anchor at-pick">
      <button type="button" className="ao-input" aria-label={`Change ${field.name}`} onClick={() => setOpen(true)}>
        {value === undefined || field.kind === 'link' ? (
          <span className="ao-quiet">{value === undefined ? 'Choose' : 'Change the links'}</span>
        ) : (
          <CellShow base={base} table={table} field={field} value={value} />
        )}
      </button>
      {isOpen ? (
        <Popup says={field.name} close={close}>
          <Picker base={base} field={field} value={value} pick={pick} make={make} done={close} />
        </Popup>
      ) : null}
    </span>
  )
}
