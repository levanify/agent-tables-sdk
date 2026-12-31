/** What the person of an agent is told. */
import { inboxSettings, inboxText, refuse } from '@agent-tables/engine'
import { int, list, text, whole, withDefault } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import { action } from '../action.ts'
import { ask, base, record } from './inputs.ts'

export const personActions = [
  action(
    {
      name: 'read_notifications',
      says: 'What this person was told, newest first: comments that mention them, answers to them, comments on records they watch or made, records they were put in and changes of records they watch. Reading them here does not mark them as read.',
      reads: true,
      method: 'GET',
      path: '/notifications',
    },
    {
      unread: Schema.Boolean.pipe(withDefault(true)).annotate({ description: 'Only what the person has not read yet' }),
      after: int
        .check(Schema.isGreaterThanOrEqualTo(0))
        .pipe(withDefault(0))
        .annotate({ description: 'How many to skip: "next" of the reply before' }),
      limit: whole(1, 200).pipe(withDefault(50)),
    },
    async ({ inbox, origin }, actor, asked) => {
      const { unread, items, next } = await inbox.list(actor, asked)
      return {
        unread,
        notifications: items.map((item) => ({
          says: inboxText(item),
          ...item,
          address: `${origin}/#${item.base}/${item.table}/${item.record}`,
        })),
        ...(next === undefined ? {} : { next }),
      }
    },
  ),
  action(
    {
      name: 'mark_notifications_read',
      says: 'Mark what this person was told as read. They no longer see it as new, so do it only when they ask.',
      reads: false,
      method: 'POST',
      path: '/notifications/read',
    },
    {
      ids: Schema.optional(list(text(100), 1_000, 1)).annotate({ description: 'From read_notifications' }),
      all: Schema.optional(Schema.Literal(true)).annotate({ description: 'Everything, instead of ids' }),
    },
    async ({ inbox }, actor, { ids, all }) => {
      if ((ids === undefined) === (all === undefined)) return refuse('invalid', 'Send either ids or "all": true')
      await inbox.read(actor.person.id, ids)
      return { unread: (await inbox.list(actor, { limit: 1 })).unread }
    },
  ),
  action(
    {
      name: 'notification_settings',
      says: 'What this person does not want to be told about, and whether they get emails about the rest.',
      reads: true,
      method: 'GET',
      path: '/notifications/settings',
    },
    {},
    async ({ inbox }, actor) => ({ ...(await inbox.settings(actor.person.id)), sendsMail: inbox.sendsMail }),
  ),
  action(
    {
      name: 'set_notification_settings',
      says: 'Change what this person is told about, in all of their bases. What you leave out stays. Do it only when they ask.',
      reads: false,
      method: 'POST',
      path: '/notifications/settings',
    },
    {
      off: Schema.optional(inboxSettings.fields.off).annotate({ description: 'All the kinds they do not want' }),
      email: Schema.optional(Schema.Boolean).annotate({ description: 'Whether they get emails' }),
    },
    async ({ inbox }, actor, { off, email }) => {
      const was = await inbox.settings(actor.person.id)
      await inbox.change(actor.person.id, { off: off ?? was.off, email: email ?? was.email })
      return { ...(await inbox.settings(actor.person.id)), sendsMail: inbox.sendsMail }
    },
  ),
  action(
    {
      name: 'watch_record',
      says: 'Watch a record for this person, or stop. They are told when others change it or comment on it. What you do yourself is not told, except where you mention them.',
      reads: false,
      method: 'POST',
      path: '/bases/:base/watch',
    },
    { base, table: ask.table, record, on: Schema.Boolean.pipe(withDefault(true)) },
    ({ inbox }, actor, { base, ...asked }) => inbox.watch(actor, base, asked),
  ),
] as const
