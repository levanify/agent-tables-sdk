import { type Base, type Color, type ColorBy, colors, fieldsOf, type Table, type View } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { IconPress, Press } from '../../controls/press.tsx'
import { colorNames } from '../../words/names.ts'
import { say } from '../../words/say.ts'
import { Rules } from '../dialogs/rules.tsx'

type Conditions = Extract<ColorBy, { readonly conditions: unknown }>['conditions']
const heights = () =>
  ({ short: say('Short'), medium: say('Medium'), tall: say('Tall'), extraTall: say('Extra tall') }) as const

export function HeightMenu({
  view,
  pick,
}: {
  readonly view: View
  readonly pick: (height: keyof ReturnType<typeof heights>) => void
}): ReactNode {
  return (
    <div className="at-menu">
      {(Object.keys(heights()) as (keyof ReturnType<typeof heights>)[]).map((height) => (
        <button
          key={height}
          type="button"
          className="ao-press at-menu-item"
          aria-pressed={(view.rowHeight ?? 'short') === height}
          onClick={() => pick(height)}
        >
          {heights()[height]}
        </button>
      ))}
    </div>
  )
}
/** Where records get their color from: nowhere, the option of a choice, or conditions. */
export function ColorMenu({
  base,
  table,
  view: { colorBy },
  change,
}: {
  readonly base: Base
  readonly table: Table
  readonly view: View
  readonly change: (colorBy: ColorBy | null) => void
}): ReactNode {
  const fields = fieldsOf(table),
    [first] = fields,
    choices = fields.filter(({ kind }) => kind === 'choice'),
    conditions = colorBy !== undefined && 'conditions' in colorBy ? colorBy.conditions : []
  const put = (next: Conditions) => change(next.length === 0 ? null : { conditions: next }),
    set = (at: number, part: Partial<Conditions[number]>) =>
      put(conditions.map((one, index) => (index === at ? { ...one, ...part } : one)))
  const add = () => {
    if (first !== undefined)
      put([
        ...conditions,
        {
          filter: { match: 'all', rules: [{ field: first.id, test: 'filled' }] },
          color: colors[(conditions.length + 1) % colors.length] ?? 'gray',
        },
      ])
  }
  return (
    <div className="at-rules">
      <label className="ao-row">
        <span>{say('Color records by')}</span>
        <select
          className="ao-input"
          value={colorBy === undefined ? '' : 'field' in colorBy ? colorBy.field : 'conditions'}
          onChange={({ currentTarget: { value } }) => {
            if (value === 'conditions') add()
            else change(value === '' ? null : { field: value })
          }}
        >
          <option value="">{say('nothing')}</option>
          <option value="conditions">{say('conditions')}</option>
          {choices.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {conditions.map((condition, at) => (
        // Conditions have no names of their own, and only change in place.
        <fieldset key={at} className="at-condition">
          <legend>{at === 0 ? say('First') : say('Or else')}</legend>
          <div className="ao-row">
            <i className="at-swatch" data-color={condition.color} />
            <select
              className="ao-input"
              aria-label={say('Color')}
              value={condition.color}
              onChange={(event) => set(at, { color: event.currentTarget.value as Color })}
            >
              {colors.map((color) => (
                <option key={color} value={color}>
                  {colorNames()[color]}
                </option>
              ))}
            </select>
            <select
              className="ao-input"
              aria-label={say('What gets the color')}
              value={condition.field ?? ''}
              onChange={({ currentTarget: { value } }) => {
                const { filter, color } = condition
                put(
                  conditions.map((one, index) =>
                    index === at ? { filter, color, ...(value === '' ? {} : { field: value }) } : one,
                  ),
                )
              }}
            >
              <option value="">{say('the whole record')}</option>
              {fields.map(({ id, name }) => (
                <option key={id} value={id}>
                  {say('only {name}', { name })}
                </option>
              ))}
            </select>
            <IconPress
              icon="up"
              says={say('Move this condition up')}
              off={at === 0}
              onPress={() =>
                put([
                  ...conditions.slice(0, at - 1),
                  condition,
                  ...conditions.filter((_, index) => index >= at - 1 && index !== at),
                ])
              }
            />
            <IconPress
              icon="close"
              says={say('Remove this condition')}
              onPress={() => put(conditions.filter((_, index) => index !== at))}
            />
          </div>
          <Rules base={base} table={table} filter={condition.filter} change={(filter) => set(at, { filter })} />
        </fieldset>
      ))}
      {conditions.length === 0 || conditions.length >= 20 ? null : (
        <Press icon="plus" says={say('Add a condition')} onPress={add} />
      )}
    </div>
  )
}
