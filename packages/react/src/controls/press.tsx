import type { ReactNode } from 'react'
import { Icon, type IconName } from './icon.tsx'

interface Pressed {
  readonly says: string
  readonly onPress: () => void
  readonly off?: boolean
  readonly icon?: IconName
  readonly on?: boolean
  readonly look?: 'quiet' | 'plain' | 'main' | 'danger'
  /** The full name, where the words on it do not say enough by themselves. */
  readonly label?: string
}
export function Press({ says, onPress, off, icon, on, look, label }: Pressed): ReactNode {
  return (
    <button
      type="button"
      className="ao-press"
      data-look={look ?? 'quiet'}
      aria-label={label}
      disabled={off}
      aria-pressed={on}
      onClick={onPress}
    >
      {icon === undefined ? null : <Icon name={icon} />}
      {says}
    </button>
  )
}
export function IconPress({ says, onPress, off, icon, on }: Pressed & { readonly icon: IconName }): ReactNode {
  return (
    <button
      type="button"
      className="ao-press"
      title={says}
      aria-label={says}
      disabled={off}
      aria-pressed={on}
      onClick={onPress}
    >
      <Icon name={icon} />
    </button>
  )
}
export function BarGap(): ReactNode {
  return <span className="ao-bar-gap" role="separator" aria-orientation="vertical" />
}
