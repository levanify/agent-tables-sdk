import type { Choice, Dashboard, Place, Row } from '@agent-tables/engine'
import type { Update } from '../../program.ts'
import type { Draft } from './widget-draft.ts'

export type Way = 'move' | 'size'
interface Point {
  readonly x: number
  readonly y: number
}
interface Drag {
  readonly id: string
  readonly way: Way
  readonly from: Point
  /** Pixels for one column and one row. */
  readonly unit: Point
  readonly start: Place
  readonly place: Place
}
export interface Rows {
  readonly title: string
  readonly table: string
  readonly rows: readonly Row[]
}
/** What one person sees and does on a page. Nothing of it is saved. */
export interface Model {
  /** The record chosen in each review, by the ID of the widget. */
  readonly choices: Readonly<Record<string, Choice>>
  /** The widget that is being made or changed. */
  readonly editing: Draft | undefined
  /** The charts that show as a table of numbers. */
  readonly asNumbers: readonly string[]
  readonly drag: Drag | undefined
  /** Filters only for this person, instead of those of the page. */
  readonly own: Dashboard['filters']
  /** The records behind a part of a chart. */
  readonly shown: Rows | undefined
  /** What a screen reader says about the last step of a widget. */
  readonly told: string
  readonly isPrinting: boolean
}
export type Message =
  | { readonly is: 'choose'; readonly widget: string; readonly choice: Choice }
  | { readonly is: 'edit'; readonly widget: Draft | undefined }
  | { readonly is: 'numbers or chart'; readonly widget: string }
  | ({ readonly is: 'grab' } & Omit<Drag, 'place'>)
  | { readonly is: 'pull'; readonly to: Point }
  | { readonly is: 'let go' }
  | { readonly is: 'filter for me'; readonly filters: Dashboard['filters'] }
  | { readonly is: 'show rows'; readonly rows: Rows | undefined }
  | { readonly is: 'tell'; readonly text: string }
  | { readonly is: 'print'; readonly on: boolean }
export const start: Model = {
  choices: {},
  editing: undefined,
  asNumbers: [],
  drag: undefined,
  own: undefined,
  shown: undefined,
  told: '',
  isPrinting: false,
}
/** Where a widget is when the pointer is there. */
function pulled({ way, from, unit, start }: Drag, to: Point): Place {
  const across = Math.round((to.x - from.x) / unit.x),
    down = Math.round((to.y - from.y) / unit.y)
  return way === 'move'
    ? { ...start, x: Math.max(0, start.x + across), y: Math.max(0, start.y + down) }
    : { ...start, w: Math.max(2, Math.min(12 - start.x, start.w + across)), h: Math.max(2, start.h + down) }
}
const isSame = (a: Place, b: Place): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
function next(model: Model, message: Message): Model {
  const { asNumbers, drag } = model
  switch (message.is) {
    case 'choose':
      return { ...model, choices: { ...model.choices, [message.widget]: message.choice } }
    case 'edit':
      return { ...model, editing: message.widget }
    case 'numbers or chart': {
      const { widget } = message,
        others = asNumbers.filter((id) => id !== widget)
      return { ...model, asNumbers: others.length < asNumbers.length ? others : [...asNumbers, widget] }
    }
    case 'grab': {
      const { is: _is, ...grabbed } = message
      return { ...model, drag: { ...grabbed, place: grabbed.start } }
    }
    case 'pull': {
      if (drag === undefined) return model
      const place = pulled(drag, message.to)
      // The same model, so that the page is not drawn again for every pixel.
      return isSame(place, drag.place) ? model : { ...model, drag: { ...drag, place } }
    }
    case 'let go':
      return { ...model, drag: undefined }
    case 'filter for me':
      return { ...model, own: message.filters }
    case 'show rows':
      return { ...model, shown: message.rows }
    case 'tell':
      return { ...model, told: message.text }
    case 'print':
      return { ...model, isPrinting: message.on }
  }
}
export const update: Update<Model, Message> = (model, message) => [next(model, message), []]
