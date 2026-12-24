import { isZone } from '@agent-tables/engine'
import type { ReactNode } from 'react'
import { say } from '../words/say.ts'

export const zoneHere = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone
export const ZoneChoice = ({
  value,
  change,
}: {
  readonly value: string
  readonly change: (zone: string) => void
}): ReactNode => (
  <label className="ao-field">
    {say('Time zone')}
    <select className="ao-input" value={value} onChange={(event) => change(event.currentTarget.value)}>
      {[...new Set([value, zoneHere(), 'UTC', ...Intl.supportedValuesOf('timeZone')])].filter(isZone).map((zone) => (
        <option key={zone} value={zone}>
          {zone.replaceAll('_', ' ')}
        </option>
      ))}
    </select>
  </label>
)
