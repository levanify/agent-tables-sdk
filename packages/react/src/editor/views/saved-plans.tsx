import { baselinesFor, type Table, type View } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { useMayBuild } from '../../cells/base-now.ts'
import type { Act } from '../../cells/input.tsx'
import { PopupPress } from '../../controls/popup.tsx'
import { IconPress, Press } from '../../controls/press.tsx'
import { newId } from '../../host.ts'
import { changeView } from '../fields.ts'
import { dayNumber, said, today } from './days.ts'

/** How far a record is from where it was in a saved plan. */
export const slipText = (days: number): string => {
  const count = Math.abs(days)
  if (days === 0) return 'as planned'
  if (days > 0) return count === 1 ? '1 day late' : `${count} days late`
  return count === 1 ? '1 day early' : `${count} days early`
}

/** Remembers the plan as it is now, and picks which one shows under the bars. */
export function SavedPlans({
  act,
  table,
  view,
}: {
  readonly act: Act
  readonly table: Table
  readonly view: View
}): ReactNode {
  const plans = baselinesFor(table, view)
  return (
    <PopupPress icon="history" says="Saved plans" on={plans.some(({ id }) => id === view.baseline)}>
      {() => <Plans act={act} table={table} view={view} />}
    </PopupPress>
  )
}
function Plans({ act, table, view }: Parameters<typeof SavedPlans>[0]): ReactNode {
  const plans = baselinesFor(table, view),
    isLocked = view.locked === true,
    mayBuild = useMayBuild(),
    [name, setName] = useState(`Plan of ${said(today(), { dateStyle: 'medium' })}`)
  const remember = () => {
    const id = `b_${newId()}`,
      add = { edit: 'addBaseline', id, table: table.id, view: view.id, name: name.trim() }
    act(isLocked ? [add] : [add, changeView(table, view, { baseline: id })], 'Remember the plan')
  }
  return (
    <div className="at-rules">
      <label className="ao-field">
        Show under the bars
        <select
          className="ao-input"
          disabled={isLocked}
          value={plans.some(({ id }) => id === view.baseline) ? view.baseline : ''}
          onChange={({ currentTarget: { value } }) =>
            act([changeView(table, view, { baseline: value === '' ? null : value })], 'Change the plan that shows')
          }
        >
          <option value="">No saved plan</option>
          {plans.map((plan) => (
            <option key={plan.id} value={plan.id}>
              {plan.name}
            </option>
          ))}
        </select>
      </label>
      {plans.map((plan) => (
        <div key={plan.id} className="ao-row">
          <span className="at-cut">{plan.name}</span>
          <span className="ao-quiet">{said(dayNumber(plan.at), { dateStyle: 'medium' })}</span>
          <span className="ao-spread" />
          {!mayBuild ? null : (
            <IconPress
              icon="bin"
              says={`Delete the saved plan ${plan.name}`}
              onPress={() =>
                act([{ edit: 'deleteBaseline', table: table.id, baseline: plan.id }], 'Delete a saved plan')
              }
            />
          )}
        </div>
      ))}
      {!mayBuild ? null : (
        <>
          <label className="ao-field">
            Name of the plan
            <input
              className="ao-input"
              maxLength={200}
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
            />
          </label>
          <Press says="Remember the plan now" look="plain" off={name.trim() === ''} onPress={remember} />
        </>
      )}
    </div>
  )
}
