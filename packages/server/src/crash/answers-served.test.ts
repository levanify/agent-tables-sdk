/** What a browser or a program gets from the started server itself, where the answers of the app go through a socket. */
import { connect } from 'node:net'
import { beforeAll, expect, test } from 'vitest'
import { closing, Program } from './support.ts'

let program: Program
beforeAll(async () => {
  program = await Program.start()
  const stays = closing.splice(0)
  return async () => {
    for (const close of stays.reverse()) await close()
  }
})
/** Everything but what is different each time. */
const still = (text: string) => text.replaceAll(program.origin, '{origin}').replaceAll(/\d+(?=ms)/g, '0')
async function answer(method: string, path: string, headers: Record<string, string> = {}, body?: string) {
  const response = await program.fetch(path, {
    method,
    headers,
    redirect: 'manual',
    ...(body !== undefined && { body }),
  })
  const { date, ...all } = Object.fromEntries(response.headers),
    // How long a body is and what becomes of the connection is between Node and the one who asks.
    { connection: _0, 'content-length': _1, 'keep-alive': _2, 'transfer-encoding': _3, ...rest } = all
  expect(Date.parse(date ?? '')).not.toBeNaN()
  return {
    status: response.status,
    headers: JSON.parse(still(JSON.stringify(rest))) as object,
    said: still(await response.text()),
  }
}
const own = () => ({ Cookie: program.cookie, Origin: program.origin })
test.each<
  [about: string, method: string, path: string, headers?: (() => Record<string, string>) | undefined, body?: string]
>([
  ['the health', 'GET', '/healthz'],
  ['HEAD of the health', 'HEAD', '/healthz'],
  ['an address that is not there', 'GET', '/api/nope'],
  ['the address of a base that a tool gives', 'GET', '/app/a_1'],
  ['who asks, without a session', 'GET', '/api/me'],
  ['who asks', 'GET', '/api/me', own],
  ['HEAD of the bases', 'HEAD', '/api/bases', own],
  ['OPTIONS', 'OPTIONS', '/api/bases', own],
  ['a program without a key', 'GET', '/v1/bases'],
  ['a program', 'GET', '/v1/bases', () => ({ Authorization: `Bearer ${program.key}` })],
  ['a write from another site', 'POST', '/api/bases', () => ({ ...own(), Origin: 'https://evil.example' }), '{}'],
  ['a body that is too large', 'POST', '/api/bases', own, ' '.repeat(12 * 1024 * 1024 + 1)],
  ['MCP without a key', 'POST', '/mcp', undefined, '{}'],
  ['the page to sign in', 'GET', '/access/signin'],
])('%s', async (_, method, path, headers, body) => {
  expect(await answer(method, path, headers?.(), body)).toMatchSnapshot()
})
/** Sends these very bytes and reads until the server ends the connection. */
const raw = (text: string) =>
  new Promise<string>((done, fail) => {
    const { hostname, port } = new URL(program.origin)
    let said = ''
    const socket = connect(Number(port), hostname, () => socket.write(text))
    socket.on('data', (part) => {
      said += String(part)
    })
    socket.on('close', () => done(said.split('\r\n')[0] ?? ''))
    socket.on('error', fail)
  })
test('requests that are not HTTP are refused, and the server goes on', async () => {
  const host = `Host: localhost\r\nConnection: close\r\n`
  expect({
    'no HTTP': await raw('HELLO\r\n\r\n'),
    'no host': await raw('GET /healthz HTTP/1.1\r\nConnection: close\r\n\r\n'),
    'headers that are too large': await raw(`GET /healthz HTTP/1.1\r\n${host}X: ${'x'.repeat(20_000)}\r\n\r\n`),
    'an address that cannot be read': await raw(`GET /api/bases/%E0%A4%A HTTP/1.1\r\n${host}\r\n`),
    'an address with a host': await raw(`GET http://evil.example/healthz HTTP/1.1\r\n${host}\r\n`),
    'dots in an address': await raw(`GET /assets/../../package.json HTTP/1.1\r\n${host}\r\n`),
  }).toMatchSnapshot()
  expect((await program.fetch('/healthz')).status).toBe(200)
})
