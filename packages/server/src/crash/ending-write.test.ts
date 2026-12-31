/** A change that is on its way when the program is asked to end is answered, and is there afterwards. */
import { once } from 'node:events'
import { connect } from 'node:net'
import { expect, test } from 'vitest'
import { newBase, Program, sent, setDeal, sleep } from './support.ts'

test('a change of which half has come when SIGTERM does is taken, answered and kept', async () => {
  const program = await Program.start(),
    base = await newBase((method, path, body) => program.page(method, path, body))
  await base.edit(setDeal(2))
  const body = JSON.stringify(sent('change-half', await base.revision(), [setDeal(7)])),
    { hostname, port, host } = new URL(program.origin)
  const socket = connect(Number(port), hostname)
  let answer = ''
  socket.on('data', (part) => {
    answer += String(part)
  })
  const ended = once(socket, 'close')
  await once(socket, 'connect')
  const lines = [
    `POST ${base.path}/changes HTTP/1.1`,
    ...[`Host: ${host}`, `Origin: ${program.origin}`, `Cookie: ${program.cookie}`],
    ...['Content-Type: application/json', `Content-Length: ${Buffer.byteLength(body)}`],
  ]
  socket.write(`${lines.join('\r\n')}\r\n\r\n${body.slice(0, 20)}`)
  await sleep(500)
  const stopped = program.stop()
  await sleep(1_000)
  // Nobody new comes in, and who was here before is heard.
  await expect(program.fetch('/healthz')).rejects.toThrow()
  socket.write(body.slice(20))
  await ended
  expect(answer).toMatch(/^HTTP\/1\.1 200 /)
  expect((await stopped).code).toBe(0)
  await program.again()
  expect(await base.deal()).toBe(7)
})
