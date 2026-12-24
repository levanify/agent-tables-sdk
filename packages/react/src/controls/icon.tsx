import type { ReactNode } from 'react'
import { icons } from './icon.data.ts'

export type IconName = keyof typeof icons
export function Icon({ name }: { readonly name: IconName }): ReactNode {
  return (
    <svg className="ao-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={icons[name]} />
    </svg>
  )
}
