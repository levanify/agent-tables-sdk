import type { Mark, Row, Series } from '@agent-tables/engine'
import { type KeyboardEvent, type ReactNode, useState } from 'react'
import { say } from '../../words/say.ts'

/** Something in a chart that can be read and opened. */
export interface Readable {
  readonly name: string
  readonly text: string
  readonly rows: readonly Row[]
}
export type OpenRows = (title: string, rows: readonly Row[]) => void

/** A chart as one stop of the keyboard. Arrows go from mark to mark, and Enter shows the records of one. */
export function Reader({
  says,
  marks,
  open,
  children,
}: {
  /** The whole chart in words. */
  readonly says: string
  readonly marks: readonly Readable[]
  /** Without it, the marks can only be read. */
  readonly open: OpenRows | undefined
  readonly children: (at: number | undefined, pointTo: (at: number | undefined) => void) => ReactNode
}): ReactNode {
  const [at, pointTo] = useState<number>()
  const chosen = at === undefined ? undefined : marks[at]
  const onKeyDown = (event: KeyboardEvent) => {
    const last = marks.length - 1,
      steps: Readonly<Record<string, number>> = {
        ArrowRight: Math.min(last, (at ?? -1) + 1),
        ArrowDown: Math.min(last, (at ?? -1) + 1),
        ArrowLeft: Math.max(0, (at ?? 1) - 1),
        ArrowUp: Math.max(0, (at ?? 1) - 1),
        Home: 0,
        End: last,
      },
      next = steps[event.key]
    if (next !== undefined) pointTo(next)
    else if (event.key === 'Enter' || event.key === ' ') {
      if (chosen !== undefined) open?.(chosen.name, chosen.rows)
    } else if (event.key === 'Escape') pointTo(undefined)
    else return
    event.preventDefault()
  }
  return (
    <>
      <div
        className="at-reader"
        role="group"
        aria-label={
          open === undefined
            ? say('{chart} Arrow keys read it.', { chart: says })
            : say('{chart} Arrow keys read it, and Enter shows the records.', { chart: says })
        }
        tabIndex={0}
        onKeyDown={onKeyDown}
        onBlur={() => pointTo(undefined)}
        onPointerLeave={() => pointTo(undefined)}
      >
        {children(at, pointTo)}
      </div>
      <p className="at-line-said" role="status">
        {chosen === undefined ? (
          <span className="ao-quiet">{say('Point at the chart to read it')}</span>
        ) : (
          `${chosen.name}: ${chosen.text}`
        )}
      </p>
    </>
  )
}
/** Marks with a second field are read part by part. Parts without records are passed over. */
export const readable = (point: Mark, part: Mark | undefined): Readable =>
  part === undefined ? point : { name: `${point.name}, ${part.name}`, text: part.text, rows: part.rows }

const mostSaid = 12
/** A chart in words, for those who cannot see it. */
export function inWords(kind: string, points: readonly Pick<Mark, 'name' | 'text'>[], total: number): string {
  const said = points.slice(0, mostSaid).map(({ name, text }) => `${name} ${text}`)
  const more = total > said.length ? [say('and {count} more', { count: total - said.length })] : []
  return `${kind}. ${[...said, ...more].join(', ')}.`
}

/** The names of the series. Pressing one makes it stand out, for those who cannot tell the colours apart. */
export function Legend({
  series,
  strong,
  stress,
}: {
  readonly series: readonly Series[]
  readonly strong: string | undefined
  readonly stress: (key: string | undefined) => void
}): ReactNode {
  return series.length < 2 ? null : (
    <div className="at-legend" role="group" aria-label={say('Series')}>
      {series.map(({ key, name, slot }) => (
        <button
          key={key}
          type="button"
          className="ao-press at-legend-key"
          title={say('Make it stand out')}
          aria-pressed={strong === key}
          onClick={() => stress(strong === key ? undefined : key)}
        >
          <svg className="at-key" viewBox="-7 -7 14 14" aria-hidden="true">
            <path data-slot={slot} d={shapeOf(slot)} />
          </svg>
          <span className="at-cut">{name}</span>
        </button>
      ))}
    </div>
  )
}
const shapes = [
  'M-4.500 0a4.500 4.500 0 1 0 9 0a4.500 4.500 0 1 0-9 0',
  'M-4-4h8v8h-8z',
  'M0-5.200 5 4h-10z',
  'M0-5.600 5.600 0 0 5.600-5.600 0z',
  'M-1.700-5h3.400v3.300H5v3.400H1.700V5h-3.400V1.700H-5v-3.400h3.300z',
  'M0 5.200-5-4H5z',
  'M-5-2.600-2.600-5 0-2.400 2.600-5 5-2.600 2.400 0 5 2.600 2.600 5 0 2.400-2.600 5-5 2.600-2.400 0z',
  'M-5-2h10v4h-10z',
]
/** Each series has a shape as well as a colour. */
export const shapeOf = (slot: number): string => shapes[slot - 1] ?? shapes[0] ?? ''
