/** Changes of a base, what came before them, and what was deleted. */
import { sentChange, sentUndo } from '@agent-tables/engine'
import { text } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { Bases } from '../../services/bases.ts'
import { Changes } from '../../services/changes.ts'
import { sentRevision } from '../reading.ts'
import { trashItems } from '../shapes.ts'
import { forPerson } from './asking.ts'

const { undoes: _undoes, ...known } = sentUndo.fields
const before = Schema.Struct({ before: Schema.optional(sentRevision) })

export const changeAsks = [
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/changes',
    body: sentChange,
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      return { change: yield* (yield* Changes).edit(actor, id, body) }
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/undo',
    body: sentUndo,
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      return { change: yield* (yield* Changes).undo(actor, id, body) }
    }),
  }),
  forPerson({
    method: 'GET',
    path: '/api/bases/:id/history',
    query: before,
    run: Effect.fnUntraced(function* ({ params: { id }, query }, actor) {
      return { changes: yield* (yield* Bases).history(actor, id, query.before) }
    }),
  }),
  forPerson({
    method: 'GET',
    path: '/api/bases/:id/tables/:table/records/:record/history',
    query: before,
    run: Effect.fnUntraced(function* ({ params: { id, table, record }, query }, actor) {
      return yield* (yield* Bases).recordHistory(actor, id, { table, record, before: query.before })
    }),
  }),
  forPerson({
    method: 'GET',
    path: '/api/bases/:id/trash',
    query: Schema.Struct({ after: Schema.optional(sentRevision) }),
    run: Effect.fnUntraced(function* ({ params: { id }, query }, actor) {
      return yield* (yield* Changes).trash(actor, id, query.after ?? 0)
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/trash',
    body: Schema.Struct({ ...known, items: trashItems }),
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      return yield* (yield* Changes).bringBackFromTrash(actor, id, body)
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/restore',
    body: Schema.Struct({ revision: sentRevision, changeId: text(100, 8) }),
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      return { change: yield* (yield* Changes).restore(actor, id, body.revision, body.changeId) }
    }),
  }),
] as const
