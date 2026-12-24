import {
  type Base,
  type Cell,
  type Field,
  nameOf,
  type Option,
  optionsIn,
  type Table,
  textOf,
} from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { Icon } from '../controls/icon.tsx'

export const Chip = ({ option }: { readonly option: Option }): ReactNode => (
  <span className="at-chip" data-color={option.color}>
    {option.name}
  </span>
)
/** A cell as people read it. */
export function CellShow({
  base,
  table,
  field,
  value,
}: {
  readonly base: Base
  readonly table: Table
  readonly field: Field
  readonly value: Cell
}): ReactNode {
  if (field.kind === 'checkbox')
    return (
      <span
        className="at-check"
        data-on={value === true}
        role="img"
        aria-label={value === true ? 'Checked' : 'Not checked'}
      >
        {value === true ? <Icon name="check" /> : null}
      </span>
    )
  if (value === undefined) return null
  switch (field.kind) {
    case 'choice':
    case 'choices':
      return (
        <span className="at-chips">
          {optionsIn(field, value).map((option) => (
            <Chip key={option.id} option={option} />
          ))}
        </span>
      )
    case 'link': {
      const target = base.tables[field.table]
      return target === undefined || !Array.isArray(value) ? null : (
        <span className="at-chips">
          {(value as readonly string[]).slice(0, 20).map((id) => (
            <span key={id} className="at-chip at-record-chip">
              {nameOf(base, target, id)}
            </span>
          ))}
          {value.length > 20 ? <span className="ao-quiet">+{value.length - 20}</span> : null}
        </span>
      )
    }
    case 'rating':
      return (
        <span className="at-stars" role="img" aria-label={`${String(value)} of 5`}>
          {'★'.repeat(Number(value))}
        </span>
      )
    case 'email':
    case 'phone':
    case 'url': {
      const to = field.kind === 'url' ? String(value) : `${field.kind === 'email' ? 'mailto' : 'tel'}:${String(value)}`
      return (
        // Only these schemes are ever kept in such a field.
        <a href={to} target={field.kind === 'url' ? '_blank' : undefined} rel="noreferrer noopener" tabIndex={-1}>
          {String(value)}
        </a>
      )
    }
    case 'madeAt':
      return new Date(String(value)).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    default:
      return textOf(base, field, value, table)
  }
}
export const isRight = (field: Field, value: Cell): boolean => field.kind !== 'rating' && typeof value === 'number'
