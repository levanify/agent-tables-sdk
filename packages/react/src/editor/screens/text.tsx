import type { ReactNode } from 'react'

/** A box that saves when somebody is done with it. */
export function Text({
  says,
  value,
  save,
  rows,
  placeholder,
}: {
  readonly says: string
  readonly value: string
  readonly save: (text: string) => unknown
  readonly rows?: number
  readonly placeholder?: string
}): ReactNode {
  const shared = {
    className: 'ao-input',
    placeholder,
    defaultValue: value,
    onBlur: (event: { currentTarget: { value: string } }) => {
      const next = event.currentTarget.value.trim()
      if (next !== value) save(next)
    },
  }
  return (
    <label className="ao-field">
      {says}
      {rows === undefined ? <input key={value} {...shared} /> : <textarea key={value} rows={rows} {...shared} />}
    </label>
  )
}
