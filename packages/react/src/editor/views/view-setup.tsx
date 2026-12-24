import {
  type Base,
  canBeProgress,
  canPlace,
  type Field,
  fieldsOf,
  isNumeric,
  isOwnLink,
  type Push,
  type Scale,
  scalesOf,
  type Table,
  type View,
} from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { PopupPress } from '../../controls/popup.tsx'
import { say } from '../../words/say.ts'

const scaleNames = (): Readonly<Record<Scale, string>> => ({
  day: say('Days'),
  week: say('Weeks'),
  month: say('Months'),
  quarter: say('Quarters'),
  year: say('Years'),
  list: say('A list'),
})
const pushNames = (): Readonly<Record<Push, string>> => ({
  never: say('Stays where it is'),
  overlap: say('Moves only as far as needed'),
  keep: say('Moves along and keeps the gap'),
})
interface Choice {
  readonly id: string
  readonly name: string
}
/** The settings that only this kind of view has. */
export function ViewSetup({
  base,
  table,
  view,
  change,
}: {
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly change: (parts: Readonly<Record<string, unknown>>, says: string) => void
}): ReactNode {
  const fields = fieldsOf(table),
    fits = (test: (field: Field) => boolean) => fields.filter(test),
    scales = scalesOf(view.kind)
  const first = table.fields[view.below?.[0] ?? ''],
    under = first?.kind === 'link' ? base.tables[first.table] : undefined
  const parts: ReactNode[] = []
  const choose = (
    says: string,
    options: readonly Choice[],
    value: string | undefined,
    pick: (id: string | null) => void,
  ) =>
    parts.push(
      <label key={says} className="ao-field">
        {says}
        <select
          className="ao-input"
          value={options.some(({ id }) => id === value) ? value : ''}
          onChange={(event) => pick(event.currentTarget.value === '' ? null : event.currentTarget.value)}
        >
          <option value="">{say('None')}</option>
          {options.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>,
    )
  if (view.kind === 'kanban')
    choose(say('Add up for each lane'), fits(isNumeric), view.total, (total) => change({ total }, 'Change the total'))
  if (view.kind === 'gantt') {
    choose(say('Starts after (a link to this table)'), fits(isOwnLink(table)), view.after, (after) =>
      change({ after }, 'Change what waits for what'),
    )
    choose(say('How much is done'), fits(canBeProgress), view.progress, (progress) =>
      change({ progress }, 'Change the progress'),
    )
    parts.push(
      <label key="workdays" className="at-tick">
        <input
          type="checkbox"
          checked={view.workdays === true}
          onChange={(event) => change({ workdays: event.currentTarget.checked }, 'Change the working days')}
        />
        {say('Skip weekends when a bar moves')}
      </label>,
    )
    parts.push(
      <label key="push" className="ao-field">
        {say('When a bar moves, what waits for it')}
        <select
          className="ao-input"
          value={view.push ?? 'never'}
          onChange={(event) => change({ push: event.currentTarget.value }, 'Change what moves along')}
        >
          {(Object.keys(pushNames()) as Push[]).map((push) => (
            <option key={push} value={push}>
              {pushNames()[push]}
            </option>
          ))}
        </select>
      </label>,
      <label key="critical" className="at-tick">
        <input
          type="checkbox"
          checked={view.critical === true}
          onChange={(event) => change({ critical: event.currentTarget.checked }, 'Change the critical path')}
        />
        {say('Open with the critical path')}
      </label>,
    )
  }
  if (view.kind === 'list') {
    const own = fits(isOwnLink(table)).map(({ id, name }) => ({
        id,
        name: say('Under the record in “{name}”', { name }),
      })),
      others = fits((field) => field.kind === 'link' && field.table !== table.id)
    choose(
      say('Records stand'),
      [...own, ...others.map(({ id, name }) => ({ id, name: say('With their “{name}” below', { name }) }))],
      view.parent ?? view.below?.[0],
      (id) =>
        change(
          id === null
            ? { parent: null, below: null }
            : own.some((one) => one.id === id)
              ? { parent: id, below: null }
              : { parent: null, below: [id] },
          'Change what stands under each record',
        ),
    )
    if (first !== undefined && under !== undefined)
      choose(
        say('Under each of {name}', { name: under.name }),
        fieldsOf(under).filter(({ kind }) => kind === 'link'),
        view.below?.[1],
        (id) => change({ below: id === null ? [first.id] : [first.id, id] }, 'Change what stands under each record'),
      )
  }
  if (view.kind === 'map')
    choose(say('Where each record is'), fits(canPlace), view.place, (place) =>
      change({ place }, 'Change the location of a map'),
    )
  if (view.kind === 'gallery')
    choose(
      say('Size of the cards'),
      [
        { id: 'small', name: say('Small') },
        { id: 'medium', name: say('Medium') },
        { id: 'large', name: say('Large') },
      ],
      view.cards ?? 'medium',
      (cards) => change({ cards: cards ?? 'medium' }, 'Change the size of the cards'),
    )
  if (scales.length > 0)
    choose(
      say('Opens with'),
      scales.map((id) => ({ id, name: scaleNames()[id] })),
      view.scale ?? 'month',
      (scale) => change({ scale }, 'Change what the view opens with'),
    )
  return parts.length === 0 ? null : (
    <PopupPress icon="settings" says={say('Set up')}>
      {() => <div className="at-rules">{parts}</div>}
    </PopupPress>
  )
}
