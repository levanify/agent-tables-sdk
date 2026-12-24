import { dates } from './dates.ts'
import { dateText, momentOf } from './day.ts'
import { lists } from './lists.ts'
import { logic } from './logic.ts'
import { numberFns } from './numbers.ts'
import { places } from './places.ts'
import type { Fn, Fns } from './plain.ts'
import { text } from './text.ts'

const record: Fns = {
  RECORD_ID: {
    takes: '',
    says: 'The ID of the record.',
    example: 'RECORD_ID()',
    least: 0,
    most: 0,
    run: (_args, { id }) => id,
  },
  CREATED_TIME: {
    takes: '',
    says: 'When the record was made, in the time zone of the base.',
    example: 'CREATED_TIME()',
    least: 0,
    most: 0,
    run: (_args, { madeAt }) => {
      const date = momentOf(madeAt)
      return date === null || date === undefined ? date : dateText(date)
    },
  },
}
const kinds: Readonly<Record<string, Fns>> = {
  Logic: logic,
  Text: text,
  Numbers: numberFns,
  Dates: dates,
  Lists: lists,
  Places: places,
  Record: record,
}
export const functions: ReadonlyMap<string, Fn> = new Map(Object.values(kinds).flatMap((fns) => Object.entries(fns)))

export interface FormulaFunction {
  readonly name: string
  /** What it works with: Logic, Text, Numbers, Dates, Lists, Places or Record. */
  readonly kind: string
  /** The name with the values it takes. */
  readonly written: string
  readonly says: string
  readonly example: string
  readonly gives?: string
}
/** What people and agents should know before they use a pattern. */
export const patternLimit =
  'A cell stays blank when its pattern takes too much work. The more cells of a base have a pattern, the less each of them may take.'
/** Every function a formula can use, for people and agents to read. */
export const formulaFunctions: readonly FormulaFunction[] = Object.entries(kinds).flatMap(([kind, fns]) =>
  Object.entries(fns).map(([name, { takes, says, example, gives }]) => ({
    name,
    kind,
    written: `${name}(${takes})`,
    says,
    example,
    ...(gives === undefined ? {} : { gives }),
  })),
)
