import { type Field, fieldsOf, howOf, type Kind, type Scale, type Table, type View } from './model.ts'

/** The kinds whose values can be the lanes of a kanban. A card with several values shows in each lane. */
const laneKinds: readonly Kind[] = ['choice', 'person', 'link']
export const canBeLane = (field: Field): boolean => laneKinds.includes(field.kind)
export const isNumeric = (field: Field): boolean =>
  field.kind === 'number' ||
  field.kind === 'rating' ||
  field.kind === 'duration' ||
  field.kind === 'formula' ||
  howOf(field) !== undefined
/** Whether it can say where a record is on a map. */
export const canPlace = (field: Field): boolean => field.kind === 'location'
/** Whether it can say how much of a task is done. */
export const canBeProgress = (field: Field): boolean =>
  field.kind === 'checkbox' || (isNumeric(field) && field.kind !== 'duration')
export const isOwnLink =
  (table: Table) =>
  (field: Field): boolean =>
    field.kind === 'link' && field.table === table.id
export const scalesOf = (kind: View['kind']): readonly Scale[] =>
  kind === 'calendar'
    ? ['month', 'week', 'day', 'list']
    : kind === 'timeline' || kind === 'gantt'
      ? ['day', 'week', 'month', 'quarter', 'year']
      : []

const mostOnCard = 8,
  mostOnLine = 5
/** What a new view starts with where nobody said otherwise. */
export function viewGuess(
  table: Table,
  kind: View['kind'],
): {
  hidden?: string[]
  group?: string
  end?: string
  after?: string
  progress?: string
  parent?: string
  below?: string[]
  chart?: { kind: 'bars' | 'number'; by?: string; measure: { how: 'count' } }
  place?: string
} {
  const fields = fieldsOf(table),
    own = fields.find((field) => field.kind === 'link' && field.holds && field.table === table.id)?.id,
    link = fields.find((field) => field.kind === 'link')?.id,
    end = fields.filter((field) => field.kind === 'date')[1]?.id,
    hidden = fields.slice(mostOnCard + 1).map(({ id }) => id),
    measure = { how: 'count' } as const
  switch (kind) {
    case 'kanban': {
      const group = (fields.find((field) => field.kind === 'choice') ?? fields.find(canBeLane))?.id
      return { hidden, ...(group === undefined ? {} : { group }) }
    }
    case 'gallery':
      return { hidden }
    case 'map': {
      const place = fields.find(canPlace)?.id
      return place === undefined ? {} : { place }
    }
    case 'calendar':
    case 'timeline':
      return end === undefined ? {} : { end }
    case 'gantt': {
      const progress = fields.find((field) => field.kind === 'number' && field.format === 'percent')?.id
      return {
        ...(end === undefined ? {} : { end }),
        ...(own === undefined ? {} : { after: own }),
        ...(progress === undefined ? {} : { progress }),
      }
    }
    case 'list':
      return {
        hidden: fields.slice(mostOnLine + 1).map(({ id }) => id),
        ...(own !== undefined ? { parent: own } : link !== undefined ? { below: [link] } : {}),
      }
    case 'chart': {
      const by = (fields.find((field) => field.kind === 'choice') ?? fields.find(canBeLane) ?? fields[0])?.id
      return {
        chart: by === undefined ? { kind: 'number', measure } : { kind: 'bars', by, measure },
      }
    }
    default:
      return {}
  }
}
