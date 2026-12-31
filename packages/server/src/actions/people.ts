/** What the person of an agent is told. */
import { inboxSettings, inboxText, refuse } from '@agent-tables/engine'
import { z } from 'zod'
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
      unread: z.boolean().default(true).describe('Only what the person has not read yet'),
      after: z.int().nonnegative().default(0).describe('How many to skip: "next" of the reply before'),
      limit: z.int().min(1).max(200).default(50),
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
      ids: z.array(z.string().max(100)).min(1).max(1_000).optional().describe('From read_notifications'),
      all: z.literal(true).optional().describe('Everything, instead of ids'),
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
      off: inboxSettings.shape.off.optional().describe('All the kinds they do not want'),
      email: z.boolean().optional().describe('Whether they get emails'),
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
    { base, table: ask.table, record, on: z.boolean().default(true) },
    ({ inbox }, actor, { base, ...asked }) => inbox.watch(actor, base, asked),
  ),
] as const
