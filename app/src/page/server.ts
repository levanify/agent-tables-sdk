import { form, inboxSettings, roles, table } from '@agent-tables/engine'
import { dropping } from '@agent-tables/engine/schema'
import { say } from '@agent-tables/react'
import { messageIn, NotDone, readAs, send } from '@agent-tables/react/send'
import { Effect, Schema } from 'effect'

/** Asks the server. It rejects with a `NotDone`, whose reason is for people. */
export const ask = <T>(
  method: string,
  path: string,
  shape: Schema.ConstraintDecoder<T>,
  body?: unknown,
  headers: Readonly<Record<string, string>> = {},
): Promise<T> =>
  Effect.runPromise(
    send(path, {
      method,
      headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: body instanceof Blob ? body : JSON.stringify(body) }),
    }).pipe(
      Effect.mapError(() => new NotDone({ status: 0, message: say('There is no connection to the server') })),
      Effect.flatMap((came) =>
        came.ok
          ? readAs(shape, came)
          : new NotDone({ status: came.status, message: messageIn(came.answer) ?? say('Something went wrong') }),
      ),
    ),
  )
export const openForm = Schema.Struct({ form, table, mostInFile: Schema.Finite })
/** Of an answer that says nothing more than that it worked. */
export const nothing = dropping({})
export const role = Schema.Literals(roles)
export const person = Schema.Struct({ id: Schema.String, name: Schema.String, email: Schema.String })
export type Person = typeof person.Type
export const me = Schema.Struct({
  person: Schema.NullOr(person),
  organizations: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  /** There is nobody to share with. */
  isAlone: Schema.Boolean,
})
export type Me = typeof me.Type
export const list = Schema.Struct({
  bases: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String, updated: Schema.String, role })),
  deleted: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String, deleted: Schema.String })),
})
export type Bases = typeof list.Type
export const toldAbout = Schema.Struct({ ...inboxSettings.fields, sendsMail: Schema.Boolean })
export const made = Schema.Struct({ id: Schema.String })
export const connecting = Schema.Struct({
  address: Schema.String,
  page: Schema.NullOr(Schema.String),
  key: Schema.NullOr(Schema.String),
})
export const history = Schema.Struct({
  changes: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      revision: Schema.Finite,
      byName: Schema.String,
      via: Schema.String,
      at: Schema.String,
      says: Schema.String,
    }),
  ),
})
