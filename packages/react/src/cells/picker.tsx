import { type Base, type Cell, type FieldOf, nameOf, type Option, recordsOf } from '@agent-tables/engine'
import { type ReactNode, useDeferredValue, useState } from 'react'
import { Icon } from '../controls/icon.tsx'
import { Chip } from './show.tsx'

const mostShown = 100
interface Item {
  readonly id: string
  readonly name: string
  readonly color?: Option['color']
}
/** The list for a choice or a link: search, tick, or make a new one. */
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
  readonly field: FieldOf<'choice' | 'choices' | 'link'>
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
  const items: readonly Item[] =
    field.kind === 'link'
      ? recordItems(base, field, words)
      : field.options.filter(({ name }) => name.toLowerCase().includes(words))
  const shown = items.slice(0, mostShown),
    isKnown = words === '' || items.some(({ name }) => name.toLowerCase() === words)
  const canMake = make !== undefined && !isKnown
  const press = (id: string) => {
    if (field.kind === 'choice') {
      pick(chosen.includes(id) ? [] : [id])
      done()
    } else pick(chosen.includes(id) ? chosen.filter((one) => one !== id) : [...chosen, id])
  }
  const add = () => {
    make?.(search.trim())
    setSearch('')
    if (field.kind === 'choice') done()
  }
  return (
    <div className="at-picker">
      <input
        className="ao-input"
        aria-label={`Find in ${field.name}`}
        placeholder={make === undefined ? 'Find' : 'Find or create'}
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
      <div
        className="at-picker-list"
        role="listbox"
        aria-label={field.name}
        aria-multiselectable={field.kind !== 'choice'}
      >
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
      {items.length > mostShown ? <p className="ao-quiet">Type to find the other {items.length - mostShown}</p> : null}
      {items.length === 0 && !canMake ? <p className="ao-quiet">Nothing found</p> : null}
      {canMake ? (
        <button type="button" className="ao-press at-menu-item" onClick={add}>
          <Icon name="plus" />
          Create “{search.trim()}”
        </button>
      ) : null}
    </div>
  )
}
function recordItems(base: Base, field: FieldOf<'link'>, words: string): readonly Item[] {
  const target = base.tables[field.table]
  if (target === undefined) return []
  return recordsOf(target)
    .map(({ id }) => ({ id, name: nameOf(base, target, id) }))
    .filter(({ name }) => name.toLowerCase().includes(words))
}
