import { form, inboxSettings, roles, table } from '@agent-tables/engine'
import { say } from '@agent-tables/react'
import { z } from 'zod'

/** What the server said when it did not do something. */
export class ServerError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
const said = z.object({ message: z.string() })
export async function ask<T extends z.ZodType>(
  method: string,
  path: string,
  shape: T,
  body?: unknown,
  headers: Readonly<Record<string, string>> = {},
): Promise<z.output<T>> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: body instanceof Blob ? body : JSON.stringify(body) }),
  }).catch(() => {
    throw new ServerError(0, say('There is no connection to the server'))
  })
  const answer: unknown = await response.json().catch(() => undefined)
  if (!response.ok)
    throw new ServerError(response.status, said.safeParse(answer).data?.message ?? say('Something went wrong'))
  return shape.parse(answer)
}
export const openForm = z.object({ form, table, mostInFile: z.number() })
export const nothing = z.object({})
export const role = z.enum(roles)
export const person = z.object({ id: z.string(), name: z.string(), email: z.string() })
export type Person = z.output<typeof person>
export const me = z.object({ person: person.nullable(), isNew: z.boolean() })
export type Me = z.output<typeof me>
export const list = z.object({
  bases: z.array(z.object({ id: z.string(), title: z.string(), updated: z.string(), role })),
  deleted: z.array(z.object({ id: z.string(), title: z.string(), deleted: z.string() })),
})
export type Bases = z.output<typeof list>
export const toldAbout = inboxSettings.extend({ sendsMail: z.boolean() })
export const made = z.object({ id: z.string() })
export const members = z.object({ members: z.array(person.extend({ role })) })
export const invited = z.object({ invite: z.string().optional() })
export const keys = z.object({
  keys: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      edits: z.boolean(),
      created: z.string(),
      used: z.string().nullable(),
    }),
  ),
})
export const history = z.object({
  changes: z.array(
    z.object({
      id: z.string(),
      revision: z.number(),
      byName: z.string(),
      via: z.string(),
      at: z.string(),
      says: z.string(),
    }),
  ),
})
