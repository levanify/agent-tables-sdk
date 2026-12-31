/** What goes to other servers, and what their answers mean. */
import { createHmac } from 'node:crypto'
import type { Json } from '@agent-tables/engine'
import { Option, Schema } from 'effect'

export interface Request {
  readonly method: string
  readonly url: string
  readonly headers: Readonly<Record<string, string>> | Headers
  readonly body?: string | undefined
}
export interface Answer {
  readonly problem?: string
  /** Whether it may work later. */
  readonly tryAgain?: boolean
  readonly status?: number
}
/** The hosts that may be sent to. Without this list, a base could reach the server's own network. */
export const notAllowed = (host: string): string =>
  `This server does not send to ${host}. Its owner can allow that with SEND_TO`
/** What went wrong names the host only, for an address can be a secret. */
export function answerOf(host: string, status: number): Answer {
  if (status >= 200 && status < 300) return { status }
  if (status >= 300 && status < 400)
    return { status, problem: `${host} wants this sent somewhere else, which is not done` }
  return {
    status,
    problem: `${host} answered ${status}`,
    tryAgain: status >= 500 || [408, 425, 429].includes(status),
  }
}
export const noAnswer = (host: string): Answer => ({ problem: `${host} did not answer`, tryAgain: true })
const readJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json))
/** Null also for what is no JSON. */
export const jsonIn = (text: string): Json => Option.getOrNull(readJson(text))

/** The code of a refusal that trying again does not change, such as an address that is not there. */
export function refusedFor(error: unknown): number | undefined {
  const code = typeof error === 'object' && error !== null && 'responseCode' in error ? error.responseCode : undefined
  return typeof code === 'number' && code >= 500 ? code : undefined
}
/**
 * The headers and the signature follow https://www.standardwebhooks.com, for which there are libraries: the HMAC
 * with SHA-256 of `{webhook-id}.{webhook-timestamp}.{body}`, in base64 after "v1,". The key is what follows
 * "whsec_" in the secret, read as base64.
 */
export const signatureOf = (secret: string, id: string, time: string, body: string): string =>
  `v1,${createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64'))
    .update(`${id}.${time}.${body}`)
    .digest('base64')}`
