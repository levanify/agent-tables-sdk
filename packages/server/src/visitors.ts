import type { Context } from 'hono'

/** The first half of an IPv6 address. One visitor has all the addresses that share it. */
function network(address: string): string {
  const [front = [], back = []] = address.split('::').map((part) => part.split(':').filter((one) => one !== ''))
  const middle = address.includes('::') ? Array.from({ length: 8 - front.length - back.length }, () => '0') : []
  return [...front, ...middle, ...back]
    .slice(0, 4)
    .map((part) => Number.parseInt(part, 16).toString(16))
    .join(':')
}
/** Some proxies write the port too, which is another one for each connection. */
const withoutPort = (address: string): string =>
  address.replace(/^\[([^\]]*)\](?::\d+)?$/, '$1').replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1')
/**
 * Who sends a request without an account, for counting tries. Each proxy in front adds the address it saw to
 * the end of a header. Whatever stands before that can be made up, so only as many are believed as are there.
 */
export function visitorOf(c: Context, proxies: number): string {
  const { incoming } = (c.env ?? {}) as { incoming?: { socket?: { remoteAddress?: string } } },
    passedOn = (c.req.header('X-Forwarded-For') ?? '').split(',').map((one) => one.trim()),
    sent = proxies === 0 ? undefined : passedOn.at(-proxies),
    address = withoutPort(sent ?? '') || incoming?.socket?.remoteAddress || 'unknown',
    plain = address.replace(/^::ffff:(?=\d+\.)/i, '')
  return plain.includes(':') && !plain.includes('.') ? network(plain) : plain
}
