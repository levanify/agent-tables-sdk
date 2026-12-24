import type { Json } from '@agent-tables/engine'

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

/** Sends one request to a host on the list. What goes wrong names the host only, for an address can be a secret. */
export async function post(
  { method, url, headers, body }: Request,
  sendTo: readonly string[],
  stop: AbortSignal,
  /** Looks for a problem in the answer of a service that says 200 to everything. */
  wrong?: (answer: Json) => string | undefined,
): Promise<Answer> {
  const { host } = new URL(url)
  if (!sendTo.includes(host)) return { problem: notAllowed(host) }
  try {
    const response = await fetch(url, {
      method,
      headers,
      ...(body === undefined ? {} : { body }),
      redirect: 'manual',
      signal: AbortSignal.any([stop, AbortSignal.timeout(10_000)]),
    })
    const { status } = response
    if (response.ok && wrong !== undefined) {
      const problem = wrong(jsonIn(await startOf(response)))
      return problem === undefined ? {} : { problem: `${host}: ${problem.slice(0, 200)}` }
    }
    await response.body?.cancel()
    if (response.ok) return { status }
    if (status >= 300 && status < 400)
      return { status, problem: `${host} wants this sent somewhere else, which is not done` }
    return {
      status,
      problem: `${host} answered ${status}`,
      tryAgain: status >= 500 || [408, 425, 429].includes(status),
    }
  } catch {
    return { problem: `${host} did not answer`, tryAgain: true }
  }
}
/** The first part of an answer. The rest is not read, however long it is. */
async function startOf({ body }: Response): Promise<string> {
  let text = ''
  if (body === null) return text
  const decoder = new TextDecoder()
  for await (const part of body) {
    text += decoder.decode(part as Uint8Array, { stream: true })
    if (text.length > 100_000) break
  }
  return text
}
function jsonIn(text: string): Json {
  try {
    return JSON.parse(text) as Json
  } catch {
    return null
  }
}
