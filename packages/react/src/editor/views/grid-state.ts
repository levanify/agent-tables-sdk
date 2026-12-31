import type { Update } from '../../program.ts'
import type { Spot } from './lines.ts'

/** A cell by what it is, so it stays chosen when records move. */
export interface Place {
  readonly row: string
  readonly field: string
  readonly group: string | undefined
}
/** The cells between two corners. The first is where the keyboard is. */
export interface Chosen {
  readonly at: Place
  readonly from: Place
}
export interface Model {
  readonly chosen: Chosen | undefined
  /** The cell that somebody writes in, and the letter they started with. */
  readonly writing: { readonly at: Place; readonly start?: string } | undefined
  /** The column whose width is being dragged. */
  readonly sizing: { readonly field: string; readonly width: number } | undefined
  /** How far the chosen cells are being continued. Nothing is written until that ends. */
  readonly filling: Spot | undefined
}
export type Message =
  | { readonly is: 'choose'; readonly cells: Chosen | undefined }
  | { readonly is: 'write'; readonly at: Place; readonly start?: string }
  | { readonly is: 'stop writing' }
  | { readonly is: 'size'; readonly field: string; readonly width: number }
  | { readonly is: 'sized' }
  | { readonly is: 'fill to'; readonly spot: Spot }
  | { readonly is: 'stop filling' }
export const start: Model = { chosen: undefined, writing: undefined, sizing: undefined, filling: undefined }
export const update: Update<Model, Message> = (model, message) => {
  switch (message.is) {
    case 'choose':
      return [{ ...model, chosen: message.cells }, []]
    case 'write': {
      const { is: _is, ...writing } = message
      return [{ ...model, writing }, []]
    }
    case 'stop writing':
      return [model.writing === undefined ? model : { ...model, writing: undefined }, []]
    case 'size':
      return [{ ...model, sizing: { field: message.field, width: message.width } }, []]
    case 'sized':
      return [{ ...model, sizing: undefined }, []]
    case 'fill to':
      return [{ ...model, filling: message.spot }, []]
    case 'stop filling':
      // Every press in the grid comes here, and most of them fill nothing.
      return [model.filling === undefined ? model : { ...model, filling: undefined }, []]
  }
}
