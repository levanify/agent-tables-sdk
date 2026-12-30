import { type Cell, cell, isList, lookedUp, lookOf, nameOf, numberText } from './cells.ts'
import { wallTime } from './days.ts'
import { exactDuration, secondsIn } from './durations.ts'
import { filesIn, mostInCell, packedFiles } from './files.ts'
import {
  type Base,
  type Field,
  type FieldOf,
  isWorkedOut,
  nameField,
  showsEach,
  type Table,
  type Value,
} from './model.ts'
import { type DecimalSign, plainDigits } from './numbers.ts'
import { peopleHere, personName } from './people.ts'
import { longestPlace, placeIn } from './places.ts'
import { isRefusal, type Refusal, refuse } from './refusal.ts'
import { longestSigned, signatureIn, signatureShown } from './signatures.ts'
import type { Json } from './tree.ts'

const longest = 100_000
const named = (text: string): string => text.trim().toLowerCase()

/** Finds a table, field or anything else by its ID, or by its name if only one has it. */
export function find<Item extends { readonly id: string; readonly name: string }>(
  what: string,
  items: Readonly<Record<string, Item>> | readonly Item[],
  key: string,
): Item | Refusal {
  const all = Array.isArray(items) ? (items as readonly Item[]) : Object.values(items as Readonly<Record<string, Item>>)
  const exact = all.find(({ id }) => id === key)
  if (exact !== undefined) return exact
  const same = all.filter(({ name }) => named(name) === named(key))
  const [only, other] = same
  if (only !== undefined && other === undefined) return only
  if (other !== undefined) return refuse('invalid', `More than one ${what} is called "${key}". Use the ID`)
  const names = all.slice(0, 30).map(({ name }) => `"${name}"`)
  return refuse(
    'not_there',
    `There is no ${what} "${key}"${names.length === 0 ? '' : `. There are ${names.join(', ')}`}`,
  )
}

const written =
  /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::[0-5]\d(?:[.,]\d+)?)?\s?(Z|([+-])([01]\d|2[0-3]):?([0-5]\d)?)?)?$/i
/**
 * Reads a day, with or without a time. A time with an offset is a moment, so it becomes the time that the clocks of
 * the base show then. Where only the day counts, it is the day that was written.
 */
export function dateIn(text: string, withTime: boolean, zone?: string): string | undefined {
  const [, day, time = '00:00', offset, way, hours = 0, minutes = 0] = written.exec(text.trim()) ?? []
  if (day === undefined) return undefined
  const start = Date.parse(`${day}T${time}Z`)
  if (Number.isNaN(start) || new Date(start).toISOString().slice(0, 10) !== day) return undefined
  if (!withTime) return day
  if (offset === undefined) return `${day}T${time}`
  const ahead = (Number(hours) * 60 + Number(minutes)) * (way === '-' ? -1 : 1)
  return new Date(wallTime(zone, start - ahead * 60_000)).toISOString().slice(0, 16)
}
function numberIn(input: Json, field: FieldOf<'number'>, sign?: DecimalSign): number | undefined {
  if (typeof input === 'number') return Number.isFinite(input) ? input : undefined
  // The pattern below takes far too long for a very long text, and no number is that long.
  if (typeof input !== 'string' || input.length > 400) return undefined
  const written = input.replaceAll(/\s/g, '').replace(field.symbol, ''),
    percent = written.endsWith('%'),
    text = plainDigits(percent ? written.slice(0, -1) : written, sign)
  if (text === undefined || !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text)) return undefined
  const number = Number(text)
  // A code with so many digits would come back as another one.
  if (/^[-+]?\d{16,}$/.test(text) && BigInt(number) !== BigInt(text)) return undefined
  return Number.isFinite(number) ? (percent ? number / 100 : number) : undefined
}
/** Records and people can also be written the way they are read, as {"id": ..., "name": ...}. */
const listIn = (input: Json): readonly string[] | undefined => {
  if (!Array.isArray(input) && typeof input !== 'string' && !isNamed(input)) return undefined
  const list = (Array.isArray(input) ? input : [input]).map((item) => (isNamed(item) ? item.id : item))
  return list.every((item) => typeof item === 'string') ? list : undefined
}
const isNamed = (input: Json): input is { readonly id: string } =>
  typeof input === 'object' && input !== null && 'id' in input && typeof input.id === 'string'

/** Finds the option by ID or name. The caller may offer to make the ones that are missing. */
export type NewOption = (field: FieldOf<'choice' | 'choices'>, name: string) => string | undefined
function optionIn(field: FieldOf<'choice' | 'choices'>, text: string, make: NewOption | undefined): string | Refusal {
  const found =
    field.options.find(({ id }) => id === text) ?? field.options.find(({ name }) => named(name) === named(text))
  if (found !== undefined) return found.id
  const names = field.options.map(({ name }) => `"${name}"`).join(', ')
  return (
    make?.(field, text.trim()) ?? refuse('invalid', `"${text}" is not an option of ${field.name}. There are ${names}`)
  )
}
function recordIn(base: Base, target: Table, text: string): string | Refusal {
  if (target.records[text] !== undefined) return text
  const first = nameField(target)
  const found =
    first === undefined
      ? []
      : Object.keys(target.records).filter((id) => named(nameOf(base, target, id)) === named(text))
  const [only, other] = found
  if (only !== undefined && other === undefined) return only
  return refuse(
    'not_there',
    other === undefined
      ? `There is no record "${text}" in ${target.name}`
      : `More than one record in ${target.name} is called "${text}". Use the ID`,
  )
}
/** Finds somebody by ID, or by name among those who have this base. Who has left stays in what is there already. */
function personIn(base: Base, field: Field, text: string): string | Refusal {
  if (base.people !== undefined && Object.hasOwn(base.people, text)) return text
  const here = peopleHere(base),
    [only, other] = here.filter(({ name }) => named(name) === named(text))
  if (only !== undefined && other === undefined) return only.id
  if (other !== undefined) return refuse('invalid', `More than one person here is called "${text}". Use the ID`)
  const names = here.slice(0, 30).map(({ name }) => `"${name}"`)
  return refuse(
    'not_there',
    `Nobody called "${text}" has this base, so ${field.name} cannot name them${names.length === 0 ? '' : `. There are ${names.join(', ')}`}`,
  )
}
/** Several names in one text, unless the whole text is one of them. */
const splitUnless = (input: Json, isOne: (text: string) => boolean): readonly string[] | undefined =>
  typeof input === 'string' && !isOne(input) ? input.split(',').filter((part) => part.trim() !== '') : listIn(input)

/**
 * Turns what a person or an agent wrote into what the field keeps. Null is blank. `sign` is for a number out of a
 * column that says how it writes decimals.
 */
export function valueIn(
  base: Base,
  field: Field,
  input: Json,
  make?: NewOption,
  sign?: DecimalSign,
): Value | null | Refusal {
  if (isWorkedOut(field)) return refuse('invalid', `${field.name} is worked out by itself and cannot be written`)
  if (input === null || input === '' || (Array.isArray(input) && input.length === 0)) return null
  const no = (needs: string) =>
    refuse('invalid', `${field.name} needs ${needs}, not ${JSON.stringify(input).slice(0, 100)}`)
  switch (field.kind) {
    case 'number': {
      const { lowest, highest } = field,
        number = numberIn(input, field, sign)
      const shown = (limit: number) => numberText(limit, field)
      if (number === undefined)
        return no(/^\D*\d{16,}\D*$/.test(String(input)) ? 'a number of at most 15 digits' : 'a number')
      if (lowest !== undefined && number < lowest)
        return no(highest === undefined ? `${shown(lowest)} or more` : `${shown(lowest)} to ${shown(highest)}`)
      if (highest !== undefined && number > highest)
        return no(lowest === undefined ? `${shown(highest)} or less` : `${shown(lowest)} to ${shown(highest)}`)
      return number
    }
    case 'rating': {
      const stars = Number(input),
        most = field.most ?? 5
      return stars === 0
        ? null
        : Number.isInteger(stars) && stars >= 1 && stars <= most
          ? stars
          : no(`a number from 1 to ${most}`)
    }
    case 'duration':
      return secondsIn(input, field.seconds) ?? no('a length of time such as 1:30, 90m or 1h 30m')
    case 'person': {
      const list = splitUnless(input, (text) => !isRefusal(personIn(base, field, text)))
      if (list === undefined) return no('a list of people')
      const ids: string[] = []
      for (const text of list) {
        const id = personIn(base, field, text)
        if (isRefusal(id)) return id
        if (!ids.includes(id)) ids.push(id)
      }
      return ids.length > 1 && !field.many ? no('one person') : ids
    }
    case 'checkbox': {
      const text = named(String(input))
      if (input === true || input === 1 || ['true', 'yes', 'y', '1', 'x', '✓', 'checked'].includes(text)) return true
      return input === false || input === 0 || ['false', 'no', 'n', '0', 'unchecked'].includes(text)
        ? null
        : no('true or false')
    }
    case 'date':
      return (
        (typeof input === 'string' ? dateIn(input, field.time, base.zone) : undefined) ??
        no(field.time ? 'a date and time such as 2026-01-31T09:30' : 'a date such as 2026-01-31')
      )
    case 'choice':
      return typeof input === 'string' ? optionIn(field, input, make) : no('one option')
    case 'choices': {
      const list = splitUnless(input, (text) =>
        field.options.some(({ id, name }) => id === text || named(name) === named(text)),
      )
      if (list === undefined) return no('a list of options')
      const ids: string[] = []
      for (const text of list) {
        const id = optionIn(field, text, make)
        if (isRefusal(id)) return id
        if (!ids.includes(id)) ids.push(id)
      }
      return ids
    }
    case 'link': {
      const target = base.tables[field.table],
        list = listIn(input)
      if (target === undefined || list === undefined) return no('a list of records')
      const ids: string[] = []
      for (const text of list) {
        const id = recordIn(base, target, text)
        if (isRefusal(id)) return id
        if (!ids.includes(id)) ids.push(id)
      }
      return ids
    }
    case 'files': {
      const files = packedFiles(input)
      return files !== undefined && files.length > mostInCell
        ? refuse('too_large', `${field.name} holds at most ${mostInCell} files`)
        : (files ?? no('a list of files, each as it was read (add_file puts a new one in)'))
    }
    case 'location': {
      const place = placeIn(input)
      if (place === undefined)
        return no(
          'an address, a point such as "1.3521, 103.8198" (north or south first), or "Address (1.3521, 103.8198)"',
        )
      return place.length > longestPlace
        ? refuse('too_large', `${field.name} holds at most ${longestPlace} characters`)
        : place || null
    }
    case 'signature':
      return signatureIn(input) ?? no(`a signature: {"typed": a name of at most ${longestSigned} characters}`)
    default: {
      const text =
        typeof input === 'string'
          ? input
          : typeof input === 'number' || typeof input === 'boolean'
            ? String(input)
            : undefined
      if (text === undefined) return no('text')
      if (text.length > longest) return refuse('too_large', `${field.name} holds at most ${longest} characters`)
      // Only addresses that a browser may open safely.
      if (field.kind === 'url' && !/^https?:\/\/\S+$/i.test(text.trim()))
        return no('an address that starts with https://')
      return field.kind === 'long' || field.kind === 'text' ? text : text.trim()
    }
  }
}

/** A cell the way an agent reads it, and can write it back: names for options, IDs with names for links. */
export function readable(base: Base, table: Table, id: string, field: Field): Json {
  const row = table.records[id]
  if (row === undefined) return null
  return said(base, table, field, cell(base, table, row, field))
}
function said(base: Base, table: Table | undefined, field: Field, value: Cell): Json {
  if (value === undefined) return null
  if (showsEach(field) && table !== undefined) {
    const { look, table: from, cells } = lookedUp(base, field, value, table)
    if (showsEach(look)) return value
    return cells.flatMap((one) => {
      const read = said(base, from, look, one)
      return isList(look) && Array.isArray(read) ? read : [read]
    })
  }
  if (field.kind === 'person')
    return Array.isArray(value) ? value.map((to: string) => ({ id: to, name: personName(base, to) })) : null
  if (typeof value === 'number' && lookOf(base, field, table).field.kind === 'duration') return exactDuration(value)
  if (field.kind === 'choice') return field.options.find((option) => option.id === value)?.name ?? null
  if (field.kind === 'choices')
    return field.options.flatMap((option) => (Array.isArray(value) && value.includes(option.id) ? [option.name] : []))
  if (field.kind === 'files') return filesIn(value) as unknown as Json
  if (lookOf(base, field, table).field.kind === 'signature') return signatureShown(value)
  if (field.kind === 'link') {
    const target = base.tables[field.table]
    return target === undefined || !Array.isArray(value)
      ? null
      : value.map((to: string) => ({ id: to, name: nameOf(base, target, to) }))
  }
  return value
}

/** How the value of a rule about this field is read: any number of people or options, and for a lookup what it takes. */
export function ruleField(base: Base, table: Table, field: Field): Field {
  const look = showsEach(field) ? lookOf(base, field, table).field : field
  const about = { id: field.id, name: field.name, order: field.order }
  if (look.kind === 'person') return { ...look, ...about, many: true }
  // A rule can ask for more than the field takes.
  if (look.kind === 'number') return { ...look, ...about, lowest: undefined, highest: undefined }
  return showsEach(field) && look.kind === 'choice' ? { ...look, ...about, kind: 'choices' } : { ...look, ...about }
}
