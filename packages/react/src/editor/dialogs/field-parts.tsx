import {
  type AiSetting,
  aiOf,
  type Base,
  type barcodes,
  type Cell,
  type dateLooks,
  type Field,
  type FieldOf,
  type Filter,
  fieldsOf,
  fieldTakes,
  formulaShown,
  isWorkedOut,
  type Json,
  type Kind,
  keepRules,
  type Option,
  promptShown,
  rulesIn,
  sourceTable,
  type Table,
  takesFrom,
} from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { typed, ValueInput } from '../../cells/input.tsx'
import { ratingSigns } from '../../cells/show.tsx'
import { say } from '../../words/say.ts'
import { Rules } from './rules.tsx'

/** What somebody has filled in so far. It holds the parts of every kind, so that trying another kind loses nothing. */
export interface Draft {
  readonly description: string
  readonly start: Cell
  readonly startsWithMe: boolean
  readonly unique: boolean
  readonly rich: boolean
  readonly most: number
  readonly icon: NonNullable<FieldOf<'rating'>['icon']>
  readonly grouped: boolean
  readonly bar: boolean
  readonly lowest: string
  readonly highest: string
  readonly look: NonNullable<FieldOf<'date'>['look']>
  readonly half: boolean
  readonly many: boolean
  readonly seconds: boolean
  readonly code: FieldOf<'barcode'>['code']
  readonly prefix: string
  readonly digits: number
  readonly fields: readonly string[]
  readonly label: string
  readonly address: string
  readonly single: boolean
  readonly filter: Filter | undefined
  /** With names in its prompt, and not IDs. */
  readonly ai: AiSetting | undefined
}
export function draftOf(base: Base, table: Table, field: Field | undefined): Draft {
  const is = <K extends Kind>(kind: K) => (field?.kind === kind ? (field as FieldOf<K>) : undefined),
    start = field !== undefined && 'default' in field ? field.default : undefined,
    number = is('number'),
    counting = is('rollup') ?? is('lookup') ?? is('match') ?? is('link'),
    target =
      counting === undefined
        ? undefined
        : takesFrom(counting)
          ? sourceTable(base, table, counting)
          : base.tables[counting.table]
  const ai = aiOf(field)
  const isMe = field?.kind === 'person' && Array.isArray(start) && start.includes('me')
  return {
    description: field?.description ?? '',
    start:
      field?.kind === 'person' && Array.isArray(start)
        ? (start as readonly string[]).filter((id) => id !== 'me')
        : typeof start === 'number' && field !== undefined && field.kind !== 'rating'
          ? typed(field, start)
          : start,
    startsWithMe: isMe,
    unique: field !== undefined && 'unique' in field && field.unique === true,
    rich: is('long')?.rich === true,
    most: is('rating')?.most ?? 5,
    icon: is('rating')?.icon ?? 'star',
    grouped: number?.grouped !== false,
    bar: number?.bar === true,
    lowest: number?.lowest === undefined ? '' : String(number.lowest),
    highest: number?.highest === undefined ? '' : String(number.highest),
    look: is('date')?.look ?? 'iso',
    half: is('date')?.half === true,
    many: is('person')?.many === true,
    seconds: is('duration')?.seconds === true,
    code: is('barcode')?.code ?? 'qr',
    prefix: is('counter')?.prefix ?? '',
    digits: is('counter')?.digits ?? 1,
    fields: (is('changedAt') ?? is('changedBy'))?.fields ?? [],
    label: is('button')?.label ?? 'Open',
    address: field?.kind === 'button' ? formulaShown(table, { formula: field.address }) : '',
    single: is('link')?.single === true,
    filter: counting?.filter && keepRules(counting.filter, (rule) => target?.fields[rule.field] !== undefined),
    ai: ai && { ...ai, prompt: promptShown(table, ai) },
  }
}
interface OptionDraft extends Pick<Option, 'name' | 'color'> {
  readonly key: string
}
const limit = (text: string): number | null =>
  text.trim() === '' || !Number.isFinite(Number(text)) ? null : Number(text)
function startIn(kind: Kind, draft: Draft, options: readonly OptionDraft[]): Json {
  const { start, startsWithMe, unique } = draft
  if (unique && fieldTakes(kind, 'unique')) return null
  if (kind === 'choice' || kind === 'choices') {
    // An option that is new here has no ID yet, but it has a name.
    const names = options
      .filter(({ key }) => (Array.isArray(start) ? start.includes(key) : key === start))
      .map(({ name }) => name)
    return kind === 'choice' ? (names[0] ?? null) : names
  }
  if (kind === 'person') return [...(startsWithMe ? ['me'] : []), ...(Array.isArray(start) ? start : [])]
  return Array.isArray(start) ? null : ((start as Json | undefined) ?? null)
}
/** What the draft says about a field of this kind, as the edits take it. */
export function partsOf(
  kind: Kind,
  draft: Draft,
  options: readonly OptionDraft[],
  isMoney: boolean,
): Record<string, unknown> {
  const { description, unique, rich, most, icon, grouped, bar, look, half, many, seconds, code } = draft
  const { prefix, digits, fields, label, address, single, filter } = draft
  const own: Partial<Record<Kind, Record<string, unknown>>> = {
    long: { rich },
    rating: { most, icon },
    number: { grouped, bar: bar && !isMoney, lowest: limit(draft.lowest), highest: limit(draft.highest) },
    date: { look, half },
    person: { many },
    duration: { seconds },
    barcode: { code },
    counter: { prefix, digits },
    changedAt: { fields },
    changedBy: { fields },
    button: { label: label.trim() || 'Open', address },
    link: { single, filter: filter ?? null },
    rollup: { filter: filter ?? null },
    lookup: { filter: filter ?? null },
    match: { filter: filter ?? null },
  }
  return {
    description,
    ...(fieldTakes(kind, 'default') ? { default: startIn(kind, draft, options) } : {}),
    ...(fieldTakes(kind, 'unique') ? { unique } : {}),
    ...(fieldTakes(kind, 'ai') ? { ai: draft.ai ?? null } : {}),
    ...own[kind],
  }
}

function Tick({
  says,
  on,
  change,
}: {
  readonly says: string
  readonly on: boolean
  readonly change: (on: boolean) => void
}) {
  return (
    <label className="at-tick">
      <input type="checkbox" checked={on} onChange={(event) => change(event.currentTarget.checked)} />
      {says}
    </label>
  )
}
function Choose<One extends string>({
  says,
  value,
  among,
  change,
}: {
  readonly says: string
  readonly value: One
  readonly among: Readonly<Record<One, string>>
  readonly change: (one: One) => void
}) {
  return (
    <label className="ao-field">
      {says}
      <select className="ao-input" value={value} onChange={(event) => change(event.currentTarget.value as One)}>
        {(Object.entries(among) as [One, string][]).map(([one, name]) => (
          <option key={one} value={one}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}
const iconNames = (): Readonly<Record<Draft['icon'], string>> => ({
  star: `${ratingSigns.star} ${say('star')}`,
  heart: `${ratingSigns.heart} ${say('heart')}`,
  dot: `${ratingSigns.dot} ${say('dot')}`,
  flag: `${ratingSigns.flag} ${say('flag')}`,
})
const lookNames = (): Readonly<Record<(typeof dateLooks)[number], string>> => ({
  iso: '2026-01-31',
  local: say('The way the reader’s own language writes it'),
  dmy: '31/01/2026',
  mdy: '01/31/2026',
})
const codeNames = (): Readonly<Record<(typeof barcodes)[number], string>> => ({
  qr: say('QR code'),
  code128: 'Code 128',
  code39: 'Code 39',
  ean13: 'EAN-13',
  ean8: 'EAN-8',
  upca: 'UPC-A',
})

/** Kinds with rules about the records of the other table. */
const hasRules: readonly Kind[] = ['link', 'rollup', 'lookup', 'match']
/** The settings of a field that belong to its kind, and the ones every field has. */
export function FieldParts({
  base,
  table,
  target,
  kind,
  format,
  time,
  options,
  draft,
  change,
}: {
  readonly base: Base
  readonly table: Table
  /** The table at the other end, for links and what is taken over them. */
  readonly target: Table | undefined
  readonly kind: Kind
  readonly format: FieldOf<'number'>['format']
  readonly time: boolean
  readonly options: readonly OptionDraft[]
  readonly draft: Draft
  readonly change: (parts: Partial<Draft>) => void
}): ReactNode {
  const isUnique = draft.unique && fieldTakes(kind, 'unique')
  const about = { id: 'f_draft', name: say('New records start with'), order: 0 }
  const input = (field: Field) => (
    <ValueInput
      field={field}
      value={draft.start}
      isLive
      save={(start) => change({ start: (start ?? undefined) as Cell })}
    />
  )
  return (
    <>
      {kind !== 'long' ? null : (
        <Tick says={say('Show Markdown as formatted text')} on={draft.rich} change={(rich) => change({ rich })} />
      )}
      {kind !== 'rating' ? null : (
        <div className="ao-pair">
          <Choose
            says={say('Highest')}
            value={String(draft.most)}
            among={Object.fromEntries(Array.from({ length: 10 }, (_, at) => [String(at + 1), String(at + 1)]))}
            change={(most) => change({ most: Number(most) })}
          />
          <Choose says={say('Icon')} value={draft.icon} among={iconNames()} change={(icon) => change({ icon })} />
        </div>
      )}
      {kind !== 'number' ? null : (
        <>
          <Tick
            says={say('Set thousands apart, as in 1,200')}
            on={draft.grouped}
            change={(grouped) => change({ grouped })}
          />
          {format !== 'percent' ? null : (
            <Tick says={say('Show a bar')} on={draft.bar} change={(bar) => change({ bar })} />
          )}
          <div className="ao-pair">
            {(['lowest', 'highest'] as const).map((end) => (
              <label key={end} className="ao-field">
                {end === 'lowest' ? say('Lowest') : say('Highest')}
                <input
                  className="ao-input"
                  type="number"
                  step="any"
                  placeholder={format === 'percent' ? say('1 is 100%') : say('Any')}
                  value={draft[end]}
                  onChange={(event) => change({ [end]: event.currentTarget.value })}
                />
              </label>
            ))}
          </div>
        </>
      )}
      {kind !== 'date' ? null : (
        <>
          <Choose says={say('Shown as')} value={draft.look} among={lookNames()} change={(look) => change({ look })} />
          {time ? (
            <Tick says={say('1:30 pm and not 13:30')} on={draft.half} change={(half) => change({ half })} />
          ) : null}
        </>
      )}
      {kind !== 'person' ? null : (
        <Tick says={say('Several people')} on={draft.many} change={(many) => change({ many })} />
      )}
      {kind !== 'duration' ? null : (
        <Tick says={say('With seconds')} on={draft.seconds} change={(seconds) => change({ seconds })} />
      )}
      {kind !== 'barcode' ? null : (
        <Choose says={say('Kind of code')} value={draft.code} among={codeNames()} change={(code) => change({ code })} />
      )}
      {kind !== 'counter' ? null : (
        <div className="ao-pair">
          <label className="ao-field">
            {say('Text before the number')}
            <input
              className="ao-input"
              maxLength={20}
              placeholder="INV-"
              value={draft.prefix}
              onChange={(event) => change({ prefix: event.currentTarget.value })}
            />
          </label>
          <label className="ao-field">
            {say('Digits, at least')}
            <input
              className="ao-input"
              type="number"
              min={1}
              max={12}
              value={draft.digits}
              onChange={(event) =>
                change({ digits: Math.max(1, Math.min(12, Math.round(event.currentTarget.valueAsNumber || 1))) })
              }
            />
          </label>
        </div>
      )}
      {kind !== 'changedAt' && kind !== 'changedBy' ? null : (
        <fieldset className="at-options">
          <legend>{say('Only when one of these changes. With none, any change counts')}</legend>
          {fieldsOf(table)
            .filter((field) => !isWorkedOut(field))
            .map(({ id, name }) => (
              <Tick
                key={id}
                says={name}
                on={draft.fields.includes(id)}
                change={(on) =>
                  change({ fields: on ? [...draft.fields, id] : draft.fields.filter((one) => one !== id) })
                }
              />
            ))}
        </fieldset>
      )}
      {kind !== 'button' ? null : (
        <>
          <label className="ao-field">
            {say('Text on the button')}
            <input
              className="ao-input"
              maxLength={100}
              value={draft.label}
              onChange={(event) => change({ label: event.currentTarget.value })}
            />
          </label>
          <label className="ao-field">
            {say('Address it opens')}
            <textarea
              className="ao-input at-formula"
              rows={2}
              spellCheck={false}
              placeholder={'"https://example.com/orders/" & {Code}'}
              value={draft.address}
              onChange={(event) => change({ address: event.currentTarget.value })}
            />
            <span className="ao-quiet">
              {say('A formula. Text goes in quotes and fields in braces. Only http and https addresses open.')}
            </span>
          </label>
        </>
      )}
      {kind !== 'link' ? null : (
        <Tick
          says={say('Only one record. Records that link to several keep them until a link is added')}
          on={draft.single}
          change={(single) => change({ single })}
        />
      )}
      {target === undefined || !hasRules.includes(kind) ? null : (
        <fieldset className="at-options">
          <legend>
            {kind === 'link'
              ? say('The list offers only records where')
              : kind === 'match'
                ? say('Only records count where')
                : say('Only linked records count where')}
          </legend>
          <Rules
            base={base}
            table={target}
            filter={draft.filter}
            change={(filter) => change({ filter: rulesIn(filter).length === 0 ? undefined : filter })}
          />
        </fieldset>
      )}
      {!fieldTakes(kind, 'unique') ? null : (
        <Tick
          says={say('No two records may have the same')}
          on={draft.unique}
          change={(unique) => change({ unique })}
        />
      )}
      {!fieldTakes(kind, 'default') || isUnique ? null : (
        <div className="ao-field">
          {say('New records start with')}
          {kind !== 'person' ? null : (
            <Tick
              says={say('Whoever makes the record')}
              on={draft.startsWithMe}
              change={(startsWithMe) => change({ startsWithMe, ...(draft.many ? {} : { start: undefined }) })}
            />
          )}
          {kind === 'person'
            ? draft.startsWithMe && !draft.many
              ? null
              : input({ ...about, kind, many: draft.many })
            : kind === 'choice' || kind === 'choices'
              ? input({
                  ...about,
                  kind,
                  options: options.map(({ key, name, color }) => ({ id: key, name, color })),
                })
              : kind === 'rating'
                ? input({ ...about, kind, most: draft.most, icon: draft.icon })
                : kind === 'checkbox' || kind === 'long'
                  ? input({ ...about, kind })
                  : input({ ...about, kind: 'text' })}
          {kind === 'date' ? (
            <span className="ao-quiet">{say('A date such as 2026-01-31, or today, today+7')}</span>
          ) : kind === 'duration' ? (
            <span className="ao-quiet">{say('Such as 1:30 or 90m')}</span>
          ) : kind === 'location' ? (
            <span className="ao-quiet">{say('An address, a point, or both: Office (1.3521, 103.8198)')}</span>
          ) : null}
        </div>
      )}
      <label className="ao-field">
        {say('Description')}
        <textarea
          className="ao-input"
          rows={2}
          maxLength={2_000}
          placeholder={say('What this field is for')}
          value={draft.description}
          onChange={(event) => change({ description: event.currentTarget.value })}
        />
      </label>
    </>
  )
}
