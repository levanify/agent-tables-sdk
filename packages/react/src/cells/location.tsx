import { type Cell, type Field, type Json, longestPlace, placeOf, placeText } from '@agent-tables/engine'
import { type KeyboardEvent, type ReactNode, useState } from 'react'
import { IconPress } from '../controls/press.tsx'
import { say } from '../words/say.ts'

/** Only a page that came over https, or from this computer, may ask where it is. */
const locator = (): Geolocation | undefined =>
  typeof navigator !== 'undefined' && globalThis.isSecureContext === true ? navigator.geolocation : undefined

/** An address or a point. The name that somebody wrote stays when the position is put in. */
export function LocationInput({
  field,
  value,
  save,
  label,
  isLive,
}: {
  readonly field: Pick<Field, 'name'>
  readonly value: Cell
  readonly save: (value: Json) => void
  readonly label: string
  readonly isLive: boolean
}): ReactNode {
  const [state, setState] = useState<'asking' | 'refused' | 'failed'>()
  const text = String(value ?? '')
  const ask = () => {
    setState('asking')
    locator()?.getCurrentPosition(
      ({ coords: { latitude, longitude } }) => {
        setState(undefined)
        save(placeText({ address: placeOf(text).address, point: { latitude, longitude } }))
      },
      ({ code }) => setState(code === 1 ? 'refused' : 'failed'),
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 60_000 },
    )
  }
  const shared = {
    className: 'ao-input',
    'aria-label': label,
    maxLength: longestPlace,
    placeholder: say('Address (1.3521, 103.8198)'),
  }
  return (
    <span className="at-beside">
      {isLive ? (
        <input {...shared} value={text} onChange={(event) => save(event.currentTarget.value)} />
      ) : (
        <input
          key={text}
          {...shared}
          defaultValue={text}
          onBlur={(event) => {
            if (event.currentTarget.value !== text) save(event.currentTarget.value)
          }}
          onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            event.currentTarget.blur()
          }}
        />
      )}
      {locator() === undefined ? null : (
        <IconPress
          icon="locate"
          says={say('Use my position for {name}', { name: field.name })}
          off={state === 'asking'}
          onPress={ask}
        />
      )}
      {state === undefined ? null : (
        <span className="ao-quiet" role="status">
          {state === 'asking'
            ? say('Looking for your position')
            : state === 'refused'
              ? say('Your browser does not let this page see your position')
              : say('Your position was not found. Try again, or write the address')}
        </span>
      )}
    </span>
  )
}
