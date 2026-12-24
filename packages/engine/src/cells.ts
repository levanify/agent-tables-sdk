import { asText, type Formula, type Plain, parseFormula, work } from './formula.ts'
import {
  type Base,
  type Field,
  type FieldOf,
  type How,
  nameField,
  type Option,
  type Row,
  recordsOf,
  type Table,
  type Value,
} from './model.ts'
import { isRefusal } from './refusal.ts'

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
export function gather(values: readonly Cell[], how: Exclude<How, 'list' | 'count'>): number | string | undefined {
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
  const sum = numbers.reduce((total, value) => total + value, 0)
  // Without this, 0.1 + 0.2 would show as 0.30000000000000004.
  const exact = Number.parseFloat((how === 'sum' ? sum : sum / numbers.length).toPrecision(15))
  return how === 'average' && numbers.length === 0 ? undefined : exact
}

const known = new WeakMap<Base, Map<string, Cell>>()
export function cell(base: Base, table: Table, row: Row, field: Field): Cell {
  switch (field.kind) {
    case 'link': {
      const to = linked(base, field, row)
      return to.length === 0 ? undefined : to
    }
    case 'counter':
      return row.number
    case 'madeAt':
      return row.at
    case 'madeBy':
      return row.by
    case 'choice': {
      const value = row.values[field.id]
      return field.options.some(({ id }) => id === value) ? value : undefined
    }
    case 'choices': {
      const kept = optionsIn(field, row.values[field.id] ?? []).map(({ id }) => id)
      return kept.length === 0 ? undefined : kept
    }
    case 'rollup':
    case 'formula': {
      let done = known.get(base)
      if (done === undefined) {
        done = new Map()
        known.set(base, done)
      }
      const key = `${row.id}/${field.id}`
      if (done.has(key)) return done.get(key)
      // A field that needs itself finds this blank, so a loop ends.
      done.set(key, undefined)
      const value =
        field.kind === 'formula' ? formulaCell(base, table, row, field) : rollupCell(base, table, row, field)
      done.set(key, value)
      return value
    }
    default:
      return row.values[field.id]
  }
}
function formulaCell(base: Base, table: Table, row: Row, field: FieldOf<'formula'>): Cell {
  const formula = formulaOf(field.formula)
  if (formula === undefined) return undefined
  const value = work(formula, (id) => {
    const from = table.fields[id]
    return from === undefined ? null : plain(base, table, row, from)
  })
  return value === null || value === '' ? undefined : value
}
/** A cell as formulas see it: numbers, dates and checks as they are, the rest as people read it. */
function plain(base: Base, table: Table, row: Row, field: Field): Plain {
  const value = cell(base, table, row, field)
  if (field.kind === 'checkbox') return value === true
  if (value === undefined) return null
  return Array.isArray(value) || field.kind === 'choice' ? textOf(base, field, value) : (value as Plain)
}
function rollupCell(base: Base, table: Table, row: Row, field: FieldOf<'rollup'>): Cell {
  const link = table.fields[field.link]
  if (link?.kind !== 'link') return undefined
  const target = base.tables[link.table],
    ids = linked(base, link, row)
  if (field.how === 'count') return ids.length
  const from = target?.fields[field.field]
  if (target === undefined || from === undefined) return undefined
  const cells = ids.flatMap((id) => {
    const one = target.records[id]
    return one === undefined ? [] : [cell(base, target, one, from)]
  })
  if (field.how !== 'list') return gather(cells, field.how)
  const texts = [...new Set(cells.map((value) => textOf(base, from, value)).filter((text) => text !== ''))]
  return texts.length === 0 ? undefined : texts.join(', ')
}

const grouped = new Map<number, Intl.NumberFormat>()
export function numberText(value: number, field?: FieldOf<'number'>): string {
  if (field === undefined) return String(value)
  let format = grouped.get(field.decimals)
  if (format === undefined) {
    format = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: field.decimals,
      maximumFractionDigits: field.decimals,
    })
    grouped.set(field.decimals, format)
  }
  if (field.format === 'percent') return `${format.format(value * 100)}%`
  if (field.format === 'money') return `${value < 0 ? '-' : ''}${field.symbol}${format.format(Math.abs(value))}`
  return format.format(value)
}
/** The field a worked-out value looks like, so a total of prices shows as a price. */
function looksLike(base: Base, field: Field, table?: Table): Field {
  if (field.kind !== 'rollup' || field.how === 'count' || field.how === 'list') return field
  const link = table?.fields[field.link]
  return (link?.kind === 'link' ? base.tables[link.table]?.fields[field.field] : undefined) ?? field
}
/** A cell in words, as it is shown, searched and exported. */
export function textOf(base: Base, shown: Field, value: Cell, table?: Table): string {
  if (value === undefined) return ''
  const field = looksLike(base, shown, table)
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
    case 'date':
      return field.time ? String(value).replace('T', ' ').slice(0, 16) : String(value).slice(0, 10)
    case 'madeAt':
      return String(value).replace('T', ' ').slice(0, 16)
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
    field === undefined || field.kind === 'link' ? '' : textOf(base, field, cell(base, table, row, field), table)
  return text === '' ? 'Unnamed' : text
}
