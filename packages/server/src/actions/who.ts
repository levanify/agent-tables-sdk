/** Who asks, as what follows knows them. Only the doors call these. */
import type { AgentIdentity, Identity } from '@agent-access/client/effect'
import { Context, Effect } from 'effect'
import { type Actor, agentOf, personOf } from '../rules/people.ts'
import { Crowd } from '../services/crowd.ts'
import { Agent } from './action.ts'

/** Somebody who is signed in, at a page. */
export class Person extends Context.Service<Person, Actor>()('tables/Person') {}

export const atPage = (identity: Identity) => Context.make(Person, personOf(identity))
export const asAgent = (identity: AgentIdentity) => Context.make(Agent, agentOf(identity))
/** Whom a base can name is known elsewhere, and what follows cannot wait for it. */
export const gather = (base: string) => Effect.flatMap(Crowd, (crowd) => crowd.load(base))
