import {
  type Base,
  cell,
  type Field,
  groups,
  type Json,
  nameField,
  nameOf,
  type Option,
  peopleHere,
  personName,
  type RawEdit,
  type Row,
  recordsOf,
  type Table,
} from '@agent-tables/engine'

/** A table with more records than this shows only the lanes that have cards. */
const mostLanes = 100
export interface Lane {
  /** An option, a person or a record. Empty for blanks. */
  readonly key: string
  readonly name: string
  readonly color?: Option['color']
  readonly rows: readonly Row[]
}
/** The lanes of a kanban, also those that have no cards yet, with the blanks last. */
export function lanesOf(base: Base, table: Table, rows: readonly Row[], by: Field): readonly Lane[] {
  const found = new Map(groups(base, table, rows, by).map((group) => [group.key, group.rows])),
    target = by.kind === 'link' ? base.tables[by.table] : undefined,
    blank: Lane = { key: '', name: '', rows: found.get('') ?? [] }
  if (by.kind === 'choice' || by.kind === 'choices')
    return [...by.options.map(({ id, name, color }) => ({ key: id, name, color, rows: found.get(id) ?? [] })), blank]
  if (by.kind === 'person') {
    const here = peopleHere(base),
      // Somebody who has left keeps a lane as long as there are cards in it.
      ids = new Set([...(here.length > mostLanes ? [] : here.map(({ id }) => id)), ...found.keys()])
    ids.delete('')
    const lanes = [...ids].map((id) => ({ key: id, name: personName(base, id), rows: found.get(id) ?? [] }))
    return [...lanes.sort((a, b) => a.name.localeCompare(b.name, 'en')), blank]
  }
  if (target === undefined) return [blank]
  const all = recordsOf(target),
    shown = all.length > mostLanes ? all.filter(({ id }) => found.has(id)) : all
  return [...shown.map(({ id }) => ({ key: id, name: nameOf(base, target, id), rows: found.get(id) ?? [] })), blank]
}
/** What a card has to hold to stand in a lane. Of several links, only the one of the lane it left goes. */
export function valueInLane(base: Base, table: Table, by: Field, record: string, from: string, to: string): Json {
  if (by.kind === 'choice') return to === '' ? null : to
  if ((by.kind === 'person' && !by.many) || (by.kind === 'link' && by.single === true)) return to === '' ? [] : [to]
  const row = table.records[record],
    now = row === undefined ? undefined : cell(base, table, row, by),
    kept = (Array.isArray(now) ? (now as readonly string[]) : []).filter((id) => id !== from && id !== to)
  return to === '' ? [] : [...kept, to]
}
export const startInLane = (by: Field, lane: string): Record<string, Json> =>
  lane === '' ? {} : { [by.id]: by.kind === 'choice' ? lane : [lane] }

/** The edits that move a card. `before` is another card, null for the end, or undefined to keep its place. */
export function moveCard(
  base: Base,
  table: Table,
  by: Field,
  card: { readonly record: string; readonly lane: string },
  lane: string,
  before: string | null | undefined,
): readonly RawEdit[] {
  const { record, lane: from } = card,
    edits: RawEdit[] = []
  if (from !== lane)
    edits.push({
      edit: 'setValues',
      table: table.id,
      records: [{ id: record, values: { [by.id]: valueInLane(base, table, by, record, from, lane) } }],
    })
  if (before !== undefined && before !== record)
    edits.push({ edit: 'moveRecords', table: table.id, records: [record], before })
  return edits
}

/** Lanes are options of a choice, or records of the linked table, so changing a lane changes those. */
export function addLane(base: Base, table: Table, by: Field, name: string): RawEdit | undefined {
  if (by.kind === 'choice')
    return { edit: 'changeField', table: table.id, field: by.id, options: [...by.options, { name }] }
  const target = by.kind === 'link' ? base.tables[by.table] : undefined,
    named = target === undefined ? undefined : nameField(target)
  return target === undefined || named?.kind !== 'text'
    ? undefined
    : { edit: 'addRecords', table: target.id, records: [{ values: { [named.id]: name } }] }
}
export function renameLane(base: Base, table: Table, by: Field, lane: string, name: string): RawEdit | undefined {
  if (by.kind === 'choice') {
    const options = by.options.map((option) => (option.id === lane ? { ...option, name } : option))
    return { edit: 'changeField', table: table.id, field: by.id, options }
  }
  const target = by.kind === 'link' ? base.tables[by.table] : undefined,
    named = target === undefined ? undefined : nameField(target)
  return target === undefined || named?.kind !== 'text'
    ? undefined
    : { edit: 'setValues', table: target.id, records: [{ id: lane, values: { [named.id]: name } }] }
}
/** Puts a lane before another one, or last with null. */
export function moveLane(table: Table, by: Field, lane: string, before: string | null): RawEdit | undefined {
  if (lane === before) return undefined
  if (by.kind === 'link') return { edit: 'moveRecords', table: by.table, records: [lane], before }
  if (by.kind !== 'choice') return undefined
  const own = by.options.filter(({ id }) => id === lane),
    rest = by.options.filter(({ id }) => id !== lane),
    at = before === null ? rest.length : rest.findIndex(({ id }) => id === before)
  return at < 0
    ? undefined
    : { edit: 'changeField', table: table.id, field: by.id, options: [...rest.slice(0, at), ...own, ...rest.slice(at)] }
}
