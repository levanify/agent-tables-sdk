/** For tests: the app as a program of its own, started the way `pnpm start` and `pnpm dev` start it. */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { onTestFinished } from 'vitest'

const app = resolve(import.meta.dirname, '..')
async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  server.close()
  if (address === null || typeof address === 'string') throw new Error('No port')
  return address.port
}
/** Runs `start` or `dev` of package.json until `stop`. */
export async function run(command: 'start' | 'dev', settings: Readonly<Record<string, string>>) {
  const port = await freePort(),
    origin = `http://localhost:${port}`
  const { PATH = '', HOME = '' } = process.env,
    child = spawn(process.execPath, ['src/main.ts', ...(command === 'dev' ? ['--dev'] : [])], {
      cwd: app,
      env: { PATH, HOME, PORT: String(port), ...(command === 'start' ? { NODE_ENV: 'production' } : {}), ...settings },
    })
  onTestFinished(() => void child.kill('SIGKILL'))
  let said = ''
  const ended = once(child, 'exit').then(([code]) => Number(code))
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (said += String(data)))
  const isUp = (async () => {
    while (!said.includes(`Agent Tables is at ${origin}`)) await new Promise((wake) => setTimeout(wake, 25))
  })()
  const code = await Promise.race([ended, isUp])
  return {
    ...{ origin, code, output: () => said },
    /** Ends it as a container does. Gives how it ended. */
    stop: () => {
      child.kill('SIGTERM')
      return ended
    },
  }
}
/** Signs in with the key of the owner, as the page does. Gives the cookie. */
export async function signIn(origin: string, key: string): Promise<string> {
  const response = await fetch(`${origin}/access/signin`, {
    method: 'POST',
    redirect: 'manual',
    headers: { Origin: origin },
    body: new URLSearchParams({ key, return: '/' }),
  })
  if (response.status !== 303) throw new Error(`Signing in: ${response.status}`)
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ')
}
export const keyIn = (said: string) => /Sign in with this key: (\S+)/.exec(said)?.[1] ?? ''
