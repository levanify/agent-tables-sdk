import { RegistryProvider } from '@effect/atom-react'
import { type ComponentProps, createElement } from 'react'

/** A page of its own, for tests. */
export const OwnPage = (given: ComponentProps<typeof RegistryProvider>) => createElement(RegistryProvider, given)
