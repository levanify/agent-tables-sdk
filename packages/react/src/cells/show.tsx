import {
  type Base,
  type Cell,
  type Field,
  type FieldOf,
  lookedUp,
  lookOf,
  nameOf,
  type Option,
  optionsIn,
  personName,
  safeAddress,
  showsEach,
  type Table,
  textOf,
} from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { Icon } from '../controls/icon.tsx'
import { say, sayWhen } from '../words/say.ts'
import { dateShown } from './dates.ts'
import { FilesShow } from './files.tsx'
import { plainMarkdown } from './markdown.ts'
import { Markdown } from './rich.tsx'
import { SignatureShow } from './signature.tsx'

export const ratingSigns: Readonly<Record<NonNullable<FieldOf<'rating'>['icon']>, string>> = {
  star: '★',
  heart: '♥',
  dot: '●',
  flag: '⚑',
}
const mostShown = 20

export const Chip = ({ option }: { readonly option: Option }): ReactNode => (
  <span className="at-chip" data-color={option.color}>
    {option.name}
  </span>
)
/** A cell as people read it. */
export function CellShow({
  base,
  table: here,
  field: kept,
  value,
  isOpen = false,
}: {
  readonly base: Base
  readonly table: Table
  readonly field: Field
  readonly value: Cell
  /** Shown on its own and not in a grid or card: links take the focus, and rich text has room for its shape. */
  readonly isOpen?: boolean
}): ReactNode {
  if (value === undefined && kept.kind !== 'checkbox') return null
  if (showsEach(kept)) return <LookedUp base={base} table={here} field={kept} value={value} isOpen={isOpen} />
  // The total of prices looks like a price, and the latest of some dates like a date.
  const { field, table = here } = lookOf(base, kept, here),
    tabIndex = isOpen ? undefined : -1
  if (field.kind === 'checkbox')
    return (
      <span
        className="at-check"
        data-on={value === true}
        role="img"
        aria-label={value === true ? say('Checked') : say('Not checked')}
      >
        {value === true ? <Icon name="check" /> : null}
      </span>
    )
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
          {(value as readonly string[]).slice(0, mostShown).map((id) => (
            <span key={id} className="at-chip at-record-chip">
              {nameOf(base, target, id)}
            </span>
          ))}
          {value.length > mostShown ? <span className="ao-quiet">+{value.length - mostShown}</span> : null}
        </span>
      )
    }
    case 'files':
      return value === undefined ? null : <FilesShow value={value} />
    case 'person':
      return !Array.isArray(value) ? null : (
        <span className="at-chips">
          {(value as readonly string[]).map((id) => (
            <span key={id} className="at-chip">
              {personName(base, id)}
            </span>
          ))}
        </span>
      )
    case 'rating':
      return (
        <span
          className="at-stars"
          role="img"
          aria-label={say('{at} of {count}', { at: Number(value), count: field.most ?? 5 })}
        >
          {ratingSigns[field.icon ?? 'star'].repeat(Number(value))}
        </span>
      )
    case 'number':
      return field.format === 'percent' && field.bar === true && typeof value === 'number' ? (
        <span className="at-share">
          <progress max={1} value={Math.max(0, Math.min(1, value))} aria-label={kept.name} />
          <span>{textOf(base, field, value)}</span>
        </span>
      ) : (
        textOf(base, field, value)
      )
    case 'date':
      return dateShown(field, String(value))
    case 'long':
      return field.rich !== true ? (
        String(value)
      ) : isOpen ? (
        <Markdown text={String(value)} />
      ) : (
        plainMarkdown(String(value))
      )
    case 'signature':
      return isOpen ? (
        <span className="at-signed">
          <SignatureShow value={value} />
        </span>
      ) : (
        <SignatureShow value={value} />
      )
    case 'button': {
      // Checked here again, whatever is in the base.
      const to = safeAddress(value)
      return to === undefined ? null : (
        <a className="at-button" href={to} target="_blank" rel="noreferrer noopener" tabIndex={tabIndex}>
          {field.label}
        </a>
      )
    }
    case 'email':
    case 'phone':
    case 'url': {
      const to = field.kind === 'url' ? String(value) : `${field.kind === 'email' ? 'mailto' : 'tel'}:${String(value)}`
      return (
        // Only these schemes are ever kept in such a field.
        <a href={to} target={field.kind === 'url' ? '_blank' : undefined} rel="noreferrer noopener" tabIndex={tabIndex}>
          {String(value)}
        </a>
      )
    }
    case 'madeAt':
    case 'changedAt':
      return sayWhen(String(value))
    default:
      return textOf(base, field, value, table)
  }
}
/** Each value of the linked records, the way it looks there. */
function LookedUp({
  base,
  table,
  field,
  value,
  isOpen,
}: {
  readonly base: Base
  readonly table: Table
  readonly field: FieldOf<'lookup' | 'match'>
  readonly value: Cell
  readonly isOpen: boolean
}): ReactNode {
  const { look, table: from = table, cells } = lookedUp(base, field, value, table)
  if (showsEach(look)) return null
  const hasChips = look.kind === 'choice' || look.kind === 'choices' || look.kind === 'link' || look.kind === 'person'
  return (
    <span className="at-chips">
      {cells.slice(0, mostShown).map((one, at) => {
        const shown = <CellShow base={base} table={from} field={look} value={one} isOpen={isOpen} />
        return (
          <span key={at} className={hasChips || look.kind === 'button' ? undefined : 'at-chip at-plain-chip'}>
            {shown}
          </span>
        )
      })}
      {cells.length > mostShown ? <span className="ao-quiet">+{cells.length - mostShown}</span> : null}
    </span>
  )
}
export const isRight = (field: Field, value: Cell): boolean =>
  field.kind !== 'rating' && !(field.kind === 'number' && field.bar === true) && typeof value === 'number'
