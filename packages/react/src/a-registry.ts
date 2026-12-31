import * as AtomRegistry from 'effect/reactivity/AtomRegistry'

/** A page of its own, for tests. */
export const newPage = (): AtomRegistry.AtomRegistry => AtomRegistry.make()
