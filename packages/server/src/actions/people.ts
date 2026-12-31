/** What the person of an agent is told. */
import { inboxItem, inboxSettings, inboxText } from '@agent-tables/engine'
import { int, list, text, whole, withDefault } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { refuse } from '../data/refusals.ts'
import type { Actor } from '../rules/people.ts'
import { Inbox } from '../services/inbox.ts'
import { act } from './action.ts'
import { ask, base, record } from './inputs.ts'
import { optional } from './shapes.ts'
import { Site } from './site.ts'

const settings = Schema.Struct({ ...inboxSettings.fields, sendsMail: Schema.Boolean })
const settingsOf = Effect.fnUntraced(function* (actor: Actor) {
  const inbox = yield* Inbox
  return { ...(yield* inbox.settings(actor.person.id)), sendsMail: inbox.sendsMail }
})

export const personActions = [
  act({
    name: 'read_notifications',
    description:
      'What this person was told, newest first: comments that mention them, answers to them, comments on records they watch or made, records they were put in and changes of records they watch. Reading them here does not mark them as read.',
    scope: 'read',
    path: '/notifications',
    input: {
      unread: Schema.Boolean.pipe(withDefault(true)).annotate({ description: 'Only what the person has not read yet' }),
      after: int
        .check(Schema.isGreaterThanOrEqualTo(0))
        .pipe(withDefault(0))
        .annotate({ description: 'How many to skip: "next" of the reply before' }),
      limit: whole(1, 200).pipe(withDefault(50)),
    },
    answer: Schema.Struct({
      unread: int,
      notifications: Schema.Array(Schema.Struct({ says: Schema.String, ...inboxItem.fields, address: Schema.String })),
      next: optional(int),
    }),
    run: Effect.fnUntraced(function* (asked, actor) {
      const { origin } = yield* Site,
        { unread, items, next } = yield* (yield* Inbox).list(actor, asked)
      return {
        unread,
        notifications: items.map((item) => ({
          says: inboxText(item),
          ...item,
          address: `${origin}/#${item.base}/${item.table}/${item.record}`,
        })),
        ...(next === undefined ? {} : { next }),
      }
    }),
  }),
  act({
    name: 'mark_notifications_read',
    description: 'Mark what this person was told as read. They no longer see it as new, so do it only when they ask.',
    scope: 'write',
    path: '/notifications/read',
    input: {
      ids: Schema.optional(list(text(100), 1_000, 1)).annotate({ description: 'From read_notifications' }),
      all: Schema.optional(Schema.Literal(true)).annotate({ description: 'Everything, instead of ids' }),
    },
    answer: Schema.Struct({ unread: int }),
    run: Effect.fnUntraced(function* ({ ids, all }, actor) {
      if ((ids === undefined) === (all === undefined)) return yield* refuse('invalid', 'Send either ids or "all": true')
      const inbox = yield* Inbox
      yield* inbox.read(actor.person.id, ids)
      return { unread: (yield* inbox.list(actor, { limit: 1 })).unread }
    }),
  }),
  act({
    name: 'notification_settings',
    description: 'What this person does not want to be told about, and whether they get emails about the rest.',
    scope: 'read',
    path: '/notifications/settings',
    input: {},
    answer: settings,
    run: (_asked, actor) => settingsOf(actor),
  }),
  act({
    name: 'set_notification_settings',
    description:
      'Change what this person is told about, in all of their bases. What you leave out stays. Do it only when they ask.',
    scope: 'write',
    path: '/notifications/settings',
    input: {
      off: Schema.optional(inboxSettings.fields.off).annotate({ description: 'All the kinds they do not want' }),
      email: Schema.optional(Schema.Boolean).annotate({ description: 'Whether they get emails' }),
    },
    answer: settings,
    run: Effect.fnUntraced(function* ({ off, email }, actor) {
      const inbox = yield* Inbox,
        was = yield* inbox.settings(actor.person.id)
      yield* inbox.change(actor.person.id, { off: off ?? was.off, email: email ?? was.email })
      return yield* settingsOf(actor)
    }),
  }),
  act({
    name: 'watch_record',
    description:
      'Watch a record for this person, or stop. They are told when others change it or comment on it. What you do yourself is not told, except where you mention them.',
    scope: 'write',
    path: '/bases/:base/watch',
    input: { base, table: ask.table, record, on: Schema.Boolean.pipe(withDefault(true)) },
    answer: Schema.Struct({ watching: Schema.Boolean }),
    run: Effect.fnUntraced(function* ({ base, ...asked }, actor) {
      return yield* (yield* Inbox).watch(actor, base, asked)
    }),
  }),
] as const
