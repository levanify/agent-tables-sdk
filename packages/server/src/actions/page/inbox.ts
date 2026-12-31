/** The person themselves: who they are, their agents, and what waits for them. */
import { type Identity, People } from '@agent-access/client/effect'
import { inboxSettings } from '@agent-tables/engine'
import { list, text } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { personOf } from '../../rules/people.ts'
import { Automation } from '../../services/automation.ts'
import { Files } from '../../services/files.ts'
import { Inbox } from '../../services/inbox.ts'
import { sentRevision } from '../reading.ts'
import { Site } from '../site.ts'
import { forPerson } from './asking.ts'

/** What a page hears before anybody is signed in, and who is. */
export const me = Effect.fnUntraced(function* (identity: Identity | null) {
  const people = yield* People,
    { sendTo, canMail } = yield* Automation,
    { limits } = yield* Files,
    { maps } = yield* Site
  const isKnown = identity !== null
  return {
    person: isKnown ? personOf(identity).person : null,
    organizations: isKnown ? identity.organizations.map(({ id, name }) => ({ id, name })) : [],
    isAlone: people.kind === 'me',
    sendTo: isKnown ? sendTo : [],
    canMail: isKnown && canMail,
    mostInFile: limits.file,
    ...(maps === undefined ? {} : { maps }),
  }
})

export const inboxAsks = [
  forPerson({
    method: 'GET',
    path: '/api/connecting',
    run: Effect.fnUntraced(function* (_, { identity }) {
      return yield* (yield* People).connecting(identity)
    }),
  }),
  forPerson({
    method: 'GET',
    path: '/api/inbox',
    query: Schema.Struct({ after: Schema.optional(sentRevision) }),
    run: Effect.fnUntraced(function* ({ query }, actor) {
      return yield* (yield* Inbox).list(actor, { after: query.after ?? 0 })
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/inbox/read',
    body: Schema.Struct({ ids: Schema.optional(list(text(100), 1_000)) }),
    run: Effect.fnUntraced(function* ({ body }, { person }) {
      yield* (yield* Inbox).read(person.id, body.ids)
    }),
  }),
  forPerson({
    method: 'GET',
    path: '/api/inbox/settings',
    run: Effect.fnUntraced(function* (_, { person }) {
      const inbox = yield* Inbox
      return { ...(yield* inbox.settings(person.id)), sendsMail: inbox.sendsMail }
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/inbox/settings',
    body: inboxSettings,
    run: Effect.fnUntraced(function* ({ body }, { person }) {
      yield* (yield* Inbox).change(person.id, body)
    }),
  }),
] as const
