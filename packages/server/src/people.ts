import type { AgentIdentity, Identity } from '@agent-access/client'

export interface Person {
  readonly id: string
  readonly name: string
  readonly email: string
}
/**
 * Who asks: a person in the browser, or an agent that acts for one. The identity says what lets them in, as it was a
 * moment ago. `bases.ts` decides with it.
 */
export interface Actor {
  readonly identity: Identity
  readonly connection?: string
  readonly trace?: string
  readonly person: Person
  readonly via: 'web' | 'agent'
  /** What others see beside a change. */
  readonly shownAs: string
  readonly mayEdit: boolean
  /** Whether they may open something to people without an account, if their organization allows that. */
  readonly mayPublish: boolean
}
export function personOf(identity: Identity): Actor {
  const { id, name, email } = identity.person
  return { identity, person: { id, name, email }, via: 'web', shownAs: name, mayEdit: true, mayPublish: true }
}
export function agentOf(identity: AgentIdentity): Actor {
  const { agent, scopes } = identity,
    { person } = personOf(identity)
  return {
    ...{ identity, person, via: 'agent' },
    connection: agent.id,
    shownAs: `${agent.name} for ${person.name}`,
    mayEdit: scopes.includes('write'),
    mayPublish: scopes.includes('publish'),
  }
}
export const mayOnlyRead = 'This agent is for reading only. Its person can connect it again and let it change bases'
