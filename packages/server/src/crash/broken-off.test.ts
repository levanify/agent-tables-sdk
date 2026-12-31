/** Somebody goes away in the middle of what they send. */
import { once } from 'node:events'
import { connect } from 'node:net'
import { expect, test } from 'vitest'
import { Program, sleep } from './support.ts'

test('the log says so without the secret in the address', async () => {
  const program = await Program.start(),
    { hostname, port, host } = new URL(program.origin)
  for (const path of ['/v1/hooks/a_1/w_1/very-secret-words', '/api/views/very-secret-words/open']) {
    const socket = connect(Number(port), hostname)
    await once(socket, 'connect')
    const lines = [`POST ${path} HTTP/1.1`, `Host: ${host}`, `Origin: ${program.origin}`, 'Content-Length: 100']
    socket.write(`${lines.join('\r\n')}\r\n\r\n{"password":`)
    await sleep(300)
    socket.destroy()
  }
  await expect.poll(() => program.said, { timeout: 5_000 }).toContain('POST /api/views/... failed:')
  expect(program.said).toContain('POST /v1/hooks/a_1/w_1/... failed:')
  expect(program.said).not.toContain('very-secret-words')
  expect((await program.fetch('/healthz')).status).toBe(200)
})
