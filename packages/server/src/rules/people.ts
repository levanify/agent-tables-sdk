import type { AgentIdentity, Identity } from '@agent-access/client/effect'

export interface Person {
  readonly id: string
  readonly name: string
  readonly email: string
}
interface Anybody {
  readonly person: Person
  /** What others see beside a change. */
  readonly shownAs: string
  readonly mayEdit: boolean
  /** Whether they may open something to people without an account, if their organization allows that. */
  readonly mayPublish: boolean
}
/** An agent that acts for a person. */
export interface Agent extends Anybody {
  readonly via: 'agent'
  readonly identity: AgentIdentity
}
/**
 * Who asks: a person in the browser, or an agent that acts for one. The identity says what lets them in, as it was a
 * moment ago. `bases.ts` decides with it.
 */
export type Actor = Agent | (Anybody & { readonly via: 'web'; readonly identity: Identity })

export function personOf(identity: Identity): Actor {
  const { id, name, email } = identity.person
  return { identity, person: { id, name, email }, via: 'web', shownAs: name, mayEdit: true, mayPublish: true }
}
export function agentOf(identity: AgentIdentity): Agent {
  const { agent, scopes } = identity,
    { person } = personOf(identity)
  return {
    ...{ identity, person, via: 'agent' },
    shownAs: `${agent.name} for ${person.name}`,
    mayEdit: scopes.includes('write'),
    mayPublish: scopes.includes('publish'),
  }
}
/** One agent as somebody connected it. People at a page have none. */
export const connectionOf = (actor: Actor): string => (actor.via === 'agent' ? actor.identity.agent.id : '')
export const mayOnlyRead = 'This agent is for reading only. Its person can connect it again and let it change bases'
