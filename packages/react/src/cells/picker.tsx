import {
  type Base,
  type Cell,
  type FieldOf,
  nameOf,
  type Option,
  passesAll,
  peopleHere,
  personName,
  recordsOf,
} from '@agent-tables/engine'
import { type ReactNode, useDeferredValue, useState } from 'react'
import { Icon } from '../controls/icon.tsx'
import { say } from '../words/say.ts'
import { Chip } from './show.tsx'

const mostShown = 100
interface Item {
  readonly id: string
  readonly name: string
  readonly color?: Option['color']
}
/** The list for a choice, a link or a person: search, tick, or make a new one. */
export function Picker({
  base,
  field,
  value,
  pick,
  make,
  done,
  start = '',
}: {
  readonly base: Base
  readonly field: FieldOf<'choice' | 'choices' | 'link' | 'person'>
  readonly value: Cell
  readonly pick: (ids: readonly string[]) => void
  /** Makes a new option or record with this name and picks it. */
  readonly make?: (name: string) => void
  readonly done: () => void
  readonly start?: string
}): ReactNode {
  const [search, setSearch] = useState(start),
    [at, setAt] = useState(0)
  const words = useDeferredValue(search).trim().toLowerCase()
  const chosen: readonly string[] = Array.isArray(value) ? value : value === undefined ? [] : [String(value)]
  const takesOne =
    field.kind === 'choice' ||
    (field.kind === 'person' && !field.many) ||
    (field.kind === 'link' && field.single === true)
  const items: readonly Item[] =
    field.kind === 'link'
      ? recordItems(base, field, words, chosen)
      : field.kind === 'person'
        ? personItems(base, words, chosen)
        : field.options.filter(({ name }) => name.toLowerCase().includes(words))
  const shown = items.slice(0, mostShown),
    isKnown = words === '' || items.some(({ name }) => name.toLowerCase() === words)
  const canMake = make !== undefined && field.kind !== 'person' && !isKnown
  const press = (id: string) => {
    if (takesOne) {
      pick(chosen.includes(id) ? [] : [id])
      done()
    } else pick(chosen.includes(id) ? chosen.filter((one) => one !== id) : [...chosen, id])
  }
  const add = () => {
    make?.(search.trim())
    setSearch('')
    if (takesOne) done()
  }
  return (
    <div className="at-picker">
      <input
        className="ao-input"
        aria-label={say('Find in {name}', { name: field.name })}
        placeholder={make === undefined || field.kind === 'person' ? say('Find') : say('Find or create')}
        data-start
        value={search}
        onChange={(event) => {
          setSearch(event.currentTarget.value)
          setAt(0)
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') setAt(Math.min(at + 1, shown.length - 1))
          else if (event.key === 'ArrowUp') setAt(Math.max(at - 1, 0))
          else if (event.key === 'Enter') {
            const one = shown[at]
            if (canMake) add()
            else if (one !== undefined) press(one.id)
          } else if (event.key === 'Tab') done()
          else return
          event.preventDefault()
        }}
      />
      <div className="at-picker-list" role="listbox" aria-label={field.name} aria-multiselectable={!takesOne}>
        {shown.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={chosen.includes(item.id)}
            data-at={index === at}
            className="ao-press at-menu-item"
            onClick={() => press(item.id)}
          >
            {item.color !== undefined ? (
              <Chip option={{ ...item, color: item.color }} />
            ) : (
              <span className="at-cut">{item.name}</span>
            )}
            {chosen.includes(item.id) ? <Icon name="check" /> : null}
          </button>
        ))}
      </div>
      {items.length > mostShown ? (
        <p className="ao-quiet">{say('Type to find the other {count}', { count: items.length - mostShown })}</p>
      ) : null}
      {items.length === 0 && !canMake ? <p className="ao-quiet">{say('Nothing found')}</p> : null}
      {canMake ? (
        <button type="button" className="ao-press at-menu-item" onClick={add}>
          <Icon name="plus" />
          {say('Create “{name}”', { name: search.trim() })}
        </button>
      ) : null}
    </div>
  )
}
/** Everybody who has the base, and who was picked before and has left, so they can be taken out. */
const personItems = (base: Base, words: string, chosen: readonly string[]): readonly Item[] =>
  [
    ...peopleHere(base),
    ...chosen
      .filter((id) => peopleHere(base).every((one) => one.id !== id))
      .map((id) => ({ id, name: personName(base, id) })),
  ].filter(({ name }) => name.toLowerCase().includes(words))
/** What is linked already is always there, also when the field no longer offers it. */
function recordItems(base: Base, field: FieldOf<'link'>, words: string, chosen: readonly string[]): readonly Item[] {
  const target = base.tables[field.table]
  if (target === undefined) return []
  return recordsOf(target)
    .filter((row) => chosen.includes(row.id) || passesAll(base, target, row, field.filter))
    .map(({ id }) => ({ id, name: nameOf(base, target, id) }))
    .filter(({ name }) => name.toLowerCase().includes(words))
}
