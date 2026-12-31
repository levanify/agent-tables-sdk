/** Bases, and what is in one. */
import { text } from '@agent-tables/engine/schema'
import { Effect, Schema } from 'effect'
import { Bases } from '../../services/bases.ts'
import { Catalog } from '../../services/catalog.ts'
import { title } from '../inputs.ts'
import { forPerson } from './asking.ts'

const organization = Schema.optional(text(100))
const titled = Schema.Struct({ title })

export const baseAsks = [
  forPerson({
    method: 'GET',
    path: '/api/bases',
    run: Effect.fnUntraced(function* (_, actor) {
      const bases = yield* Bases
      return { bases: yield* bases.list(actor), deleted: yield* bases.deleted(actor) }
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases',
    body: Schema.Struct({ title, organization }),
    run: Effect.fnUntraced(function* ({ body }, actor) {
      return { id: yield* (yield* Catalog).create(actor, body.title, { organization: body.organization }) }
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/import',
    body: Schema.Unknown,
    query: Schema.Struct({ organization }),
    run: Effect.fnUntraced(function* ({ body, query }, actor) {
      return { id: yield* (yield* Catalog).createFrom(actor, body, { organization: query.organization }) }
    }),
  }),
  forPerson({
    method: 'GET',
    path: '/api/bases/:id',
    run: Effect.fnUntraced(function* ({ params: { id } }, actor) {
      const bases = yield* Bases,
        { base: whole, ...now } = yield* bases.open(actor, id),
        { people: _people, ...saved } = whole
      return { title: yield* bases.title(id), ...now, base: saved }
    }),
  }),
  forPerson({
    method: 'GET',
    path: '/api/bases/:id/people',
    run: Effect.fnUntraced(function* ({ params: { id } }, actor) {
      const bases = yield* Bases
      yield* bases.access(actor, id)
      return { people: yield* bases.people(id) }
    }),
  }),
  forPerson({
    method: 'PATCH',
    path: '/api/bases/:id',
    body: titled,
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      yield* (yield* Catalog).rename(actor, id, body.title)
    }),
  }),
  forPerson({
    method: 'DELETE',
    path: '/api/bases/:id',
    run: Effect.fnUntraced(function* ({ params: { id } }, actor) {
      yield* (yield* Catalog).remove(actor, id)
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/bring-back',
    run: Effect.fnUntraced(function* ({ params: { id } }, actor) {
      yield* (yield* Catalog).bringBack(actor, id)
    }),
  }),
  forPerson({
    method: 'POST',
    path: '/api/bases/:id/duplicate',
    body: titled,
    run: Effect.fnUntraced(function* ({ params: { id }, body }, actor) {
      return { id: yield* (yield* Catalog).duplicate(actor, id, body.title) }
    }),
  }),
] as const
