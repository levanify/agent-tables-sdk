import {
  type Base,
  colors,
  type Field,
  type FieldOf,
  fieldsOf,
  formulaShown,
  inOrder,
  type Kind,
  type Option,
  type RawEdit,
  type RollupHow,
  type Table,
  takesFrom,
} from '@agent-tables/engine'
import type { Update } from '../../program.ts'
import { say } from '../../words/say.ts'
import { type Draft, draftOf, partsOf } from './field-parts.tsx'
import { type MatchDraft, matchOf } from './match-parts.tsx'

type OptionDraft = Pick<Option, 'name' | 'color'> & { readonly id?: string; readonly key: string }
type NumberFormat = FieldOf<'number'>['format']
/** A field while somebody makes or changes it. It holds the parts of every kind, so that trying another loses nothing. */
export interface Model {
  readonly name: string
  readonly kind: Kind
  readonly options: readonly OptionDraft[]
  readonly format: NumberFormat
  readonly decimals: number
  readonly symbol: string
  readonly time: boolean
  /** The table that a new link leads to. */
  readonly target: string
  /** The link that a rollup or a lookup follows, and the field at its other end. */
  readonly link: string
  readonly from: string
  readonly how: RollupHow
  readonly match: MatchDraft
  readonly formula: string
  readonly draft: Draft
  readonly problem: string | undefined
}
export type Message =
  /** Parts that nothing else depends on. */
  | ({ readonly is: 'fill in' } & Partial<
      Pick<Model, 'name' | 'kind' | 'symbol' | 'time' | 'from' | 'how' | 'formula'>
    >)
  | { readonly is: 'draft'; readonly parts: Partial<Draft> }
  | { readonly is: 'show as'; readonly format: NumberFormat }
  | { readonly is: 'decimals'; readonly count: number }
  | { readonly is: 'link to'; readonly table: string }
  | { readonly is: 'follow'; readonly link: string }
  | { readonly is: 'match'; readonly match: MatchDraft }
  | { readonly is: 'add option'; readonly key: string }
  | { readonly is: 'change option'; readonly key: string; readonly parts: Partial<Pick<Option, 'name' | 'color'>> }
  | { readonly is: 'move option up'; readonly key: string }
  | { readonly is: 'remove option'; readonly key: string }
  | { readonly is: 'refused'; readonly problem: string }

/** Where the field is, or will be. */
export interface Around {
  readonly base: Base
  readonly table: Table
  /** The field that changes. Undefined makes a new one. */
  readonly field: Field | undefined
}
export const linksIn = (table: Table): readonly Field[] => fieldsOf(table).filter(({ kind }) => kind === 'link')
export function startWith({ base, table, field }: Around): Model {
  const number = field?.kind === 'number' ? field : undefined
  return {
    name: field?.name ?? '',
    kind: field?.kind ?? 'text',
    options:
      field?.kind === 'choice' || field?.kind === 'choices'
        ? field.options.map((option) => ({ ...option, key: option.id }))
        : [],
    format: number?.format ?? 'plain',
    decimals: number?.decimals ?? 0,
    symbol: number?.symbol || '$',
    time: field?.kind === 'date' && field.time,
    target: inOrder(base.tables).find(({ id }) => id !== table.id)?.id ?? table.id,
    link: field?.kind === 'rollup' || field?.kind === 'lookup' ? field.link : (linksIn(table)[0]?.id ?? ''),
    from: field !== undefined && takesFrom(field) ? field.field : '',
    how: field?.kind === 'rollup' ? field.how : 'count',
    match: matchOf(base, table, field),
    formula: field?.kind === 'formula' ? formulaShown(table, field) : '',
    draft: draftOf(base, table, field),
    problem: undefined,
  }
}
/** Rules about one table say nothing about another. */
const withoutRules = (model: Model): Model => ({ ...model, draft: { ...model.draft, filter: undefined } })
function next(model: Model, message: Message): Model {
  const { options } = model
  switch (message.is) {
    case 'fill in': {
      const { is: _is, ...parts } = message
      return { ...model, ...parts }
    }
    case 'draft':
      return { ...model, draft: { ...model.draft, ...message.parts } }
    case 'show as':
      return {
        ...model,
        format: message.format,
        decimals: message.format === 'money' && model.decimals === 0 ? 2 : model.decimals,
      }
    case 'decimals':
      return { ...model, decimals: Math.max(0, Math.min(8, Math.round(message.count || 0))) }
    case 'link to':
      return { ...withoutRules(model), target: message.table }
    case 'follow':
      return { ...withoutRules(model), link: message.link }
    case 'match':
      return { ...(message.match.table === model.match.table ? model : withoutRules(model)), match: message.match }
    case 'add option': {
      const color = colors[(options.length + 1) % colors.length] ?? 'gray'
      return { ...model, options: [...options, { key: message.key, name: '', color }] }
    }
    case 'change option':
      return {
        ...model,
        options: options.map((option) => (option.key === message.key ? { ...option, ...message.parts } : option)),
      }
    case 'move option up': {
      const at = options.findIndex(({ key }) => key === message.key),
        moved = [...options]
      if (at < 1) return model
      moved.splice(at - 1, 0, ...moved.splice(at, 1))
      return { ...model, options: moved }
    }
    case 'remove option':
      return { ...model, options: options.filter(({ key }) => key !== message.key) }
    case 'refused':
      return { ...model, problem: message.problem }
  }
}
export const update: Update<Model, Message> = (model, message) => [next(model, message), []]

/** The table at the other end of a rollup, a lookup or a match. */
export function sourceOf({ kind, link, match }: Model, { base, table }: Around): Table | undefined {
  const linked = table.fields[link]
  return kind === 'match' ? base.tables[match.table] : linked?.kind === 'link' ? base.tables[linked.table] : undefined
}
/** The edit that makes or changes the field, or what is still missing. */
export function editOf(model: Model, around: Around): { readonly edit: RawEdit } | { readonly problem: string } {
  const { name, kind, options, format, decimals, symbol, time, target, link, from, how, match, formula, draft } = model,
    { table, field } = around,
    parts = partsOf(kind, draft, options, format !== 'percent'),
    isTaken = kind === 'rollup' || kind === 'lookup'
  if (kind === 'choice' || kind === 'choices')
    parts.options = options.filter((option) => option.name.trim() !== '').map(({ key: _key, ...option }) => option)
  if (kind === 'number') Object.assign(parts, { format, decimals, symbol: format === 'money' ? symbol : '' })
  if (kind === 'date') parts.time = time
  if (kind === 'link' && field === undefined) parts.table = target
  if (kind === 'formula') parts.formula = formula
  if (isTaken) Object.assign(parts, { link, ...(kind === 'rollup' ? { how } : {}) })
  if (kind === 'match') {
    const pairs = match.pairs.filter(({ here, there }) => here !== '' && there !== '')
    if (pairs.length === 0) return { problem: say('Choose the fields that have to be the same') }
    Object.assign(parts, {
      ...(field === undefined ? { table: match.table } : { fromTable: match.table }),
      pairs,
      how: match.how === '' ? null : match.how,
    })
  }
  if ((isTaken || kind === 'match') && sourceOf(model, around)?.fields[from] !== undefined)
    Object.assign(parts, field === undefined ? { field: from } : { from })
  if (isTaken && linksIn(table).length === 0) return { problem: say('Add a link to another table first') }
  if (name.trim() === '') return { problem: say('Give the field a name') }
  return {
    edit:
      field === undefined
        ? { edit: 'addField', table: table.id, field: { name: name.trim(), kind, ...parts } }
        : { edit: 'changeField', table: table.id, field: field.id, name: name.trim(), kind, ...parts },
  }
}
