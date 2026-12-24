import { durationText } from './durations.ts'
import { filesIn } from './files.ts'
import { errorShown, type Formula, parseFormula, work } from './formula.ts'
import { asText, type Plain } from './functions/plain.ts'
import {
  type Base,
  type Field,
  type FieldOf,
  type Filter,
  nameField,
  type Option,
  type RollupHow,
  type Row,
  recordsOf,
  type Table,
  type Value,
} from './model.ts'
import { authorName, personName } from './people.ts'
// biome-ignore lint/suspicious/noImportCycles: a rollup counts the records that pass a filter, and a filter reads cells.
import { passesAll } from './query.ts'
import { isRefusal } from './refusal.ts'
import { aheadOf } from './schedule.ts'

/** What a cell holds, worked out if nobody types it. Undefined is blank. */
export type Cell = Value | undefined

const formulas = new Map<string, Formula | undefined>()
function formulaOf(text: string): Formula | undefined {
  if (!formulas.has(text)) {
    if (formulas.size > 2_000) formulas.clear()
    const read = parseFormula(text)
    formulas.set(text, isRefusal(read) ? undefined : read)
  }
  return formulas.get(text)
}

const reversed = new WeakMap<object, Map<string, ReadonlyMap<string, readonly string[]>>>()
/** Which records link to each record through one field. */
function linksTo(source: Table, field: string): ReadonlyMap<string, readonly string[]> {
  const known = reversed.get(source.records) ?? new Map<string, ReadonlyMap<string, readonly string[]>>()
  reversed.set(source.records, known)
  let links = known.get(field)
  if (links === undefined) {
    const found = new Map<string, string[]>()
    for (const row of recordsOf(source)) {
      const to = row.values[field]
      if (!Array.isArray(to)) continue
      for (const id of to) {
        const list = found.get(id)
        if (list === undefined) found.set(id, [row.id])
        else list.push(row.id)
      }
    }
    links = found
    known.set(field, links)
  }
  return links
}
export function linked(base: Base, field: FieldOf<'link'>, row: Row): readonly string[] {
  const target = base.tables[field.table]
  if (target === undefined) return []
  if (!field.holds) return linksTo(target, field.mirror).get(row.id) ?? []
  const to = row.values[field.id]
  return Array.isArray(to) ? to.filter((id) => target.records[id] !== undefined) : []
}
export const optionsIn = (field: FieldOf<'choice' | 'choices'>, value: Cell): readonly Option[] => {
  const ids = Array.isArray(value) ? value : [value]
  return field.options.filter(({ id }) => ids.includes(id))
}

/** Takes many values together. Text and blanks are left out of sums. */
export function gather(
  values: readonly Cell[],
  how: 'sum' | 'average' | 'min' | 'max' | 'median' | 'range',
): number | string | undefined {
  const filled = values.filter(
      (value): value is string | number => typeof value === 'number' || typeof value === 'string',
    ),
    numbers = filled.filter((value) => typeof value === 'number')
  if (how === 'min' || how === 'max') {
    // Dates are text that sorts by itself.
    const all: readonly (string | number)[] = numbers.length > 0 ? numbers : filled
    return all.reduce<string | number | undefined>(
      (best, value) => (best === undefined || (how === 'min' ? value < best : value > best) ? value : best),
      undefined,
    )
  }
  if (how === 'median') {
    const sorted = numbers.toSorted((a, b) => a - b),
      high = sorted[Math.floor(sorted.length / 2)],
      low = sorted[Math.ceil(sorted.length / 2) - 1]
    return low === undefined || high === undefined ? undefined : exactly((low + high) / 2)
  }
  if (how === 'range') {
    const low = gather(values, 'min'),
      high = gather(values, 'max')
    if (typeof low === 'number' && typeof high === 'number') return exactly(high - low)
    // Between dates it is the number of days.
    const days = (Date.parse(String(high).slice(0, 10)) - Date.parse(String(low).slice(0, 10))) / 86_400_000
    return Number.isFinite(days) ? days : undefined
  }
  const sum = numbers.reduce((total, value) => total + value, 0)
  return how === 'average' && numbers.length === 0 ? undefined : exactly(how === 'sum' ? sum : sum / numbers.length)
}
/** Without this, 0.1 + 0.2 would show as 0.30000000000000004. */
const exactly = (value: number): number => Number.parseFloat(value.toPrecision(15))

interface WorkedOut {
  readonly cells: Map<string, Cell>
  /** The minute that NOW and TODAY gave, once a formula has asked for it. */
  minute?: number
  readonly effort: number
}
const known = new WeakMap<Base, WorkedOut>()
/** The steps that all patterns of a base may take together, which is some seconds, and those of one cell. */
const mostEffort = 2 ** 28,
  mostForCell = 2 ** 20
/**
 * What is there is split evenly between the cells that have a pattern. So a cell gives the same on the page and on
 * the server, whichever is asked first. The share halves when the cells double, so a new record seldom changes it.
 */
function effortIn(base: Base): number {
  let count = 1
  for (const table of Object.values(base.tables)) {
    const fields = Object.values(table.fields).filter((one) => one.kind === 'formula' && /regex_/i.test(one.formula))
    if (fields.length > 0) count += fields.length * recordsOf(table).length
  }
  return Math.min(mostForCell, mostEffort / 2 ** Math.ceil(Math.log2(count)))
}
/** A moment as the clocks of the base show it, with how far they are from UTC. */
function atHome(zone: string | undefined, at: string): string {
  const time = Date.parse(at)
  if (zone === undefined || Number.isNaN(time)) return at
  const ahead = aheadOf(zone, time)
  if (ahead === 0) return at
  const two = (value: number) => String(value).padStart(2, '0'),
    size = Math.abs(ahead)
  return `${new Date(time + ahead * 60_000).toISOString().slice(0, -1)}${ahead < 0 ? '-' : '+'}${two(Math.floor(size / 60))}:${two(size % 60)}`
}
const minuteNow = (): number => Math.floor(Date.now() / 60_000) * 60_000
export function cell(base: Base, table: Table, row: Row, field: Field): Cell {
  switch (field.kind) {
    case 'link': {
      const to = linked(base, field, row)
      return to.length === 0 ? undefined : to
    }
    case 'counter':
      return row.number
    case 'madeAt':
      return atHome(base.zone, row.at)
    case 'madeBy':
      return authorName(base, row.by)
    case 'changedAt': {
      const at = lastChange(base, table, row, field)?.at
      return at === undefined ? undefined : atHome(base.zone, at)
    }
    case 'changedBy': {
      const by = lastChange(base, table, row, field)?.by
      return by === undefined ? undefined : authorName(base, by)
    }
    case 'choice': {
      const value = row.values[field.id]
      return field.options.some(({ id }) => id === value) ? value : undefined
    }
    case 'choices': {
      const kept = optionsIn(field, row.values[field.id] ?? []).map(({ id }) => id)
      return kept.length === 0 ? undefined : kept
    }
    case 'rollup':
    case 'lookup':
    case 'button':
    case 'formula': {
      let done = known.get(base)
      // Cells last as long as the base stays the same, but a formula that asks for the time only for that minute.
      if (done === undefined || (done.minute !== undefined && done.minute !== minuteNow())) {
        done = { cells: new Map(), effort: effortIn(base) }
        known.set(base, done)
      }
      const { cells } = done,
        key = `${row.id}/${field.id}`
      if (cells.has(key)) return cells.get(key)
      // A field that needs itself finds this blank, so a loop ends.
      cells.set(key, undefined)
      const value =
        field.kind === 'formula'
          ? formulaCell(base, table, row, field, done)
          : field.kind === 'button'
            ? safeAddress(formulaCell(base, table, row, { ...field, kind: 'formula', formula: field.address }, done))
            : field.kind === 'lookup'
              ? lookupCell(base, table, row, field)
              : rollupCell(base, table, row, field)
      cells.set(key, value)
      return value
    }
    default:
      return row.values[field.id]
  }
}
/** The address if a browser may open it: only http and https, however it is written. */
export function safeAddress(value: unknown): string | undefined {
  const url = typeof value === 'string' && URL.canParse(value) ? new URL(value) : undefined
  return url?.protocol === 'https:' || url?.protocol === 'http:' ? url.href : undefined
}
/**
 * The last change of a record, or of some of its fields. Nothing noted changes before this was kept, so a record
 * without a note shows when and by whom it was made. Fields that are blank and were never changed show nothing.
 */
function lastChange(
  base: Base,
  table: Table,
  row: Row,
  { fields }: FieldOf<'changedAt' | 'changedBy'>,
): { readonly at: string; readonly by: string } | undefined {
  if (fields === undefined) return row.changed ?? row
  const noted = fields.flatMap((id) => row.stamps?.[id] ?? [])
  if (noted.length > 0) return noted.reduce((last, one) => (one.at > last.at ? one : last))
  return fields.some((id) => {
    const field = table.fields[id]
    return field !== undefined && cell(base, table, row, field) !== undefined
  })
    ? row
    : undefined
}
function formulaCell(base: Base, table: Table, row: Row, field: FieldOf<'formula'>, done: WorkedOut): Cell {
  const formula = formulaOf(field.formula)
  if (formula === undefined) return undefined
  const value = work(formula, {
    field: (id) => {
      const from = table.fields[id]
      return from === undefined ? null : unlessWrong(from, plain(base, table, row, from))
    },
    list: (id) => {
      const from = table.fields[id]
      return from === undefined ? [] : listed(base, table, row, from)
    },
    id: row.id,
    madeAt: atHome(base.zone, row.at),
    zone: base.zone,
    clock: () => {
      done.minute ??= minuteNow()
      return done.minute
    },
    effort: done.effort,
  })
  return value === null || value === '' ? undefined : value
}
/** The error of one formula is an error in the next. */
const unlessWrong = (field: Field, value: Plain): Plain | undefined =>
  field.kind === 'formula' && value === errorShown ? undefined : value
/** A cell as formulas see a list: each option, linked record or rolled up value by itself. */
function listed(base: Base, table: Table, row: Row, field: Field): readonly (Plain | undefined)[] {
  if (field.kind === 'rollup' && field.how === 'list') {
    const link = table.fields[field.link],
      target = link?.kind === 'link' ? base.tables[link.table] : undefined,
      from = target?.fields[field.field]
    if (link?.kind !== 'link' || target === undefined || from === undefined) return []
    return linked(base, link, row).flatMap((id) => {
      const one = target.records[id]
      return one === undefined ? [] : [unlessWrong(from, plain(base, target, one, from))]
    })
  }
  const value = cell(base, table, row, field)
  return Array.isArray(value)
    ? (value as readonly string[]).map((id) => textOf(base, field, [id]))
    : [unlessWrong(field, plain(base, table, row, field))]
}
/** A cell as formulas see it: numbers, dates and checks as they are, the rest as people read it. */
function plain(base: Base, table: Table, row: Row, field: Field): Plain {
  const value = cell(base, table, row, field)
  if (field.kind === 'checkbox') return value === true
  if (value === undefined) return null
  return Array.isArray(value) || field.kind === 'choice' ? textOf(base, field, value, table) : (value as Plain)
}
/** The cells of the linked records that count, blanks included. */
function linkedCells(
  base: Base,
  table: Table,
  row: Row,
  {
    link: linkId,
    field,
    filter,
  }: { readonly link: string; readonly field: string; readonly filter?: Filter | undefined },
):
  | {
      readonly count: number
      readonly target: Table
      readonly from: Field | undefined
      readonly cells: readonly Cell[]
    }
  | undefined {
  const link = table.fields[linkId],
    target = link?.kind === 'link' ? base.tables[link.table] : undefined
  if (link?.kind !== 'link' || target === undefined) return undefined
  const rows = linked(base, link, row).flatMap((id) => {
    const one = target.records[id]
    return one !== undefined && passesAll(base, target, one, filter) ? [one] : []
  })
  const from = target.fields[field]
  return {
    count: rows.length,
    target,
    from,
    cells: from === undefined ? [] : rows.map((one) => cell(base, target, one, from)),
  }
}
/** Every value on its own, as text. `lookedUp` gives them back as they are in the linked table. */
function lookupCell(base: Base, table: Table, row: Row, field: FieldOf<'lookup'>): Cell {
  const all = linkedCells(base, table, row, field)?.cells.flatMap((value) =>
    value === undefined ? [] : Array.isArray(value) ? (value as readonly string[]) : [String(value)],
  )
  return all === undefined || all.length === 0 ? undefined : all
}
/** What a lookup shows: the field it takes from, and each value the way that field shows it. */
export function lookedUp(base: Base, field: FieldOf<'lookup'>, value: Cell, table: Table) {
  const { field: look, table: from } = lookOf(base, field, table)
  const cells = (Array.isArray(value) ? (value as readonly string[]) : []).map((one): Cell => {
    if (look.kind === 'number' || look.kind === 'duration' || look.kind === 'rating' || look.kind === 'counter')
      return Number(one)
    if (look.kind === 'checkbox') return one === 'true'
    return isList(look) ? [one] : one
  })
  return { look, table: from, cells }
}
export const isList = ({ kind }: Field): boolean =>
  kind === 'choices' || kind === 'link' || kind === 'person' || kind === 'files' || kind === 'lookup'
function rollupCell(base: Base, table: Table, row: Row, field: FieldOf<'rollup'>): Cell {
  const found = linkedCells(base, table, row, field)
  if (found === undefined) return undefined
  const { count, target, from, cells } = found,
    { how } = field
  if (how === 'count') return count
  if (from === undefined) return undefined
  const texts = () => cells.map((value) => textOf(base, from, value, target)).filter((text) => text !== '')
  switch (how) {
    case 'list':
    case 'joined': {
      const all = how === 'list' ? [...new Set(texts())] : texts()
      return all.length === 0 ? undefined : all.join(', ')
    }
    case 'unique':
      return new Set(texts()).size
    case 'filled':
      return cells.filter(isOn).length
    // Nothing linked is neither yes nor no.
    case 'all':
      return cells.length === 0 ? undefined : cells.every(isOn)
    case 'any':
      return cells.length === 0 ? undefined : cells.some(isOn)
    default:
      return gather(cells, how)
  }
}
const isOn = (value: Cell): boolean => value !== undefined && value !== false && value !== ''

const formats = new Map<string, Intl.NumberFormat>()
export function numberText(value: number, field?: FieldOf<'number'>): string {
  if (field === undefined) return String(value)
  const key = `${field.decimals} ${field.grouped}`
  let format = formats.get(key)
  if (format === undefined) {
    format = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: field.decimals,
      maximumFractionDigits: field.decimals,
      useGrouping: field.grouped !== false,
    })
    formats.set(key, format)
  }
  if (field.format === 'percent') return `${format.format(value * 100)}%`
  if (field.format === 'money') return `${value < 0 ? '-' : ''}${field.symbol}${format.format(Math.abs(value))}`
  return format.format(value)
}
const plainHows: readonly RollupHow[] = ['count', 'list', 'joined', 'unique', 'filled']
/** The field a worked-out value looks like, and its table, so a total of prices shows as a price. */
export function lookOf(
  base: Base,
  field: Field,
  table?: Table,
  depth = 0,
): { readonly field: Field; readonly table?: Table } {
  const itself = { field, ...(table === undefined ? {} : { table }) }
  // Two lookups can point at each other.
  if (depth > 10 || (field.kind !== 'lookup' && (field.kind !== 'rollup' || plainHows.includes(field.how))))
    return itself
  if (field.kind === 'rollup' && (field.how === 'all' || field.how === 'any'))
    return { ...itself, field: { id: field.id, name: field.name, order: field.order, kind: 'checkbox' } }
  const link = table?.fields[field.link],
    target = link?.kind === 'link' ? base.tables[link.table] : undefined,
    from = target?.fields[field.field]
  if (from === undefined) return itself
  const look = lookOf(base, from, target, depth + 1)
  // The days between two dates, and the average of some stars, are plain numbers.
  return field.kind === 'rollup' &&
    ((field.how === 'range' && look.field.kind !== 'number' && look.field.kind !== 'duration') ||
      (look.field.kind === 'rating' && field.how !== 'min' && field.how !== 'max'))
    ? itself
    : look
}
/** A record number such as INV-0042. */
export const counterText = (value: number, { prefix = '', digits = 1 }: FieldOf<'counter'>): string =>
  `${prefix}${String(value).padStart(digits, '0')}`
/** A cell in words, as it is shown, searched and exported. */
export function textOf(base: Base, shown: Field, value: Cell, table?: Table): string {
  if (value === undefined) return ''
  if (shown.kind === 'lookup') {
    if (table === undefined || !Array.isArray(value)) return String(value)
    const { look, table: from, cells } = lookedUp(base, shown, value, table)
    return look.kind === 'lookup' ? value.join(', ') : cells.map((one) => textOf(base, look, one, from)).join(', ')
  }
  const { field } = lookOf(base, shown, table)
  switch (field.kind) {
    case 'number':
      return typeof value === 'number' ? numberText(value, field) : String(value)
    case 'checkbox':
      return value === true ? 'Yes' : ''
    case 'choice':
    case 'choices':
      return optionsIn(field, value)
        .map(({ name }) => name)
        .join(', ')
    case 'link': {
      const target = base.tables[field.table]
      return target === undefined || !Array.isArray(value) ? '' : value.map((id) => nameOf(base, target, id)).join(', ')
    }
    case 'files':
      return filesIn(value)
        .map(({ name }) => name)
        .join(', ')
    case 'date':
      return field.time ? String(value).replace('T', ' ').slice(0, 16) : String(value).slice(0, 10)
    case 'madeAt':
    case 'changedAt':
      return String(value).replace('T', ' ').slice(0, 16)
    case 'person':
      return (Array.isArray(value) ? value : [String(value)]).map((id) => personName(base, id)).join(', ')
    case 'duration':
      return typeof value === 'number' ? durationText(value, field.seconds) : String(value)
    case 'counter':
      return typeof value === 'number' ? counterText(value, field) : String(value)
    case 'formula':
    case 'rollup':
      return typeof value === 'number' ? String(Number.parseFloat(value.toPrecision(12))) : asText(value as Plain)
    default:
      return String(value)
  }
}
/** What a record is called: its first field. */
export function nameOf(base: Base, table: Table, id: string): string {
  const row = table.records[id],
    field = nameField(table)
  if (row === undefined) return ''
  // A first field that shows a link could lead back here for ever.
  const text =
    field === undefined || lookOf(base, field, table).field.kind === 'link'
      ? ''
      : textOf(base, field, cell(base, table, row, field), table)
  return text === '' ? 'Unnamed' : text
}
