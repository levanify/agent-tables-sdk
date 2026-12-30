import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { dirname, resolve } from 'node:path'
import { readPeople } from '@agent-access/client'
import { claude, createTables, mayBeFramed, pagePolicy, peopleOf, readMaps, smtpMail } from '@agent-tables/server'
import { getRequestListener } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'

const isDev = process.argv.includes('--dev'),
  root = resolve(import.meta.dirname, '..')
const port = Number(process.env['PORT'] ?? 4500),
  host = process.env['HOST'] ?? '127.0.0.1',
  origin = process.env['ORIGIN'] ?? `http://localhost:${port}`,
  database = resolve(process.env['DATABASE'] ?? resolve(root, '../.local/tables.db'))
/** Hosts that workflows may send records to, such as SEND_TO=hooks.example.com,localhost:9000 */
const sendTo = (process.env['SEND_TO'] ?? '')
  .split(',')
  .map((one) => one.trim())
  .filter((one) => one !== '')
/** A size in megabytes. SQLite cannot hold a content of a gigabyte, so one file stays well below that. */
function megabytes(setting: string, usual: number, most: number): number {
  const size = Number(process.env[setting] || usual)
  if (!(size > 0 && size <= most)) throw new Error(`${setting} has to be a number from 1 to ${most}, in megabytes`)
  return Math.round(size * 1_000_000)
}
const fileLimits = {
  file: megabytes('MAX_FILE_MB', 25, 500),
  base: megabytes('MAX_BASE_FILES_MB', 1_000, 1_000_000),
}
/** Writes AI fields. Without a key there are none to run, and everything else works. */
const key = process.env['AI_KEY'] || undefined,
  ai =
    key === undefined
      ? undefined
      : claude({ key, model: process.env['AI_MODEL'] || undefined, url: process.env['AI_URL'] || undefined })
const aiPerDay = Number(process.env['AI_PER_DAY'] || 1_000)
if (!(Number.isInteger(aiPerDay) && aiPerDay >= 1)) throw new Error('AI_PER_DAY has to be a whole number from 1')
/** Taken from the organization of a base for each answer, where Agent Access counts credits. */
const aiCredits = Number(process.env['AI_CREDITS'] || 0)
if (!(Number.isInteger(aiCredits) && aiCredits >= 0)) throw new Error('AI_CREDITS has to be a whole number, such as 1')

/** How many proxies stand in front, so that tries and uploads are counted for each visitor and not for the proxy. */
const proxies = Number(process.env['PROXIES'] || 0)
if (!Number.isInteger(proxies) || proxies < 0) throw new Error('PROXIES has to be a whole number, such as 1')

const maps = readMaps(process.env['MAP_TILES'], process.env['MAP_CREDIT'])

/** The mail server for emails of workflows, such as SMTP_URL=smtps://user:password@smtp.example.com. None without it. */
const { SMTP_URL: smtp = '', MAIL_FROM: from = '' } = process.env
if ((smtp === '') !== (from === '')) throw new Error('Set both SMTP_URL and MAIL_FROM, or neither')
const mail = smtp === '' ? undefined : smtpMail(smtp, from)

/** What addresses of shared views are made with. It is beside the database and not in it, for its owner's eyes only. */
function secretIn(file: string): string {
  try {
    writeFileSync(file, randomBytes(32).toString('base64url'), { mode: 0o600, flag: 'wx' })
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
  }
  const secret = readFileSync(file, 'utf8').trim()
  if (secret.length < 32) throw new Error(`${file} has no secret in it. Delete it to get a new one`)
  return secret
}
mkdirSync(dirname(database), { recursive: true })
const isAlone = !['AGENT_ACCESS_URL', 'HOST_APP_URL', 'OWNER_KEY'].some((name) => process.env[name])
/** On your own computer it starts without any setting. The key is made once, and is beside the bases. */
function localKey(): string | undefined {
  if (!isAlone || !['127.0.0.1', 'localhost', '::1'].includes(host)) return undefined
  const file = resolve(dirname(database), 'owner-key')
  if (!existsSync(file)) writeFileSync(file, `${randomBytes(18).toString('base64url')}\n`, { mode: 0o600 })
  return readFileSync(file, 'utf8').trim()
}
const ownerKey = localKey(),
  people = readPeople(ownerKey === undefined ? process.env : { ...process.env, OWNER_KEY: ownerKey }, peopleOf(origin))
const { app, close } = createTables({
  people,
  database,
  origin,
  sendTo,
  publishOutcome: collector(),
  mail,
  fileLimits,
  secret: secretIn(`${database}.key`),
  proxies,
  ai,
  aiPerDay,
  aiCredits,
  maps,
})

/** An address without a # for the pages of a base, to hand around. */
app.get('/app/:base/:page?', (c) =>
  c.redirect(
    `/#app/${['base', 'page'].flatMap((part) => encodeURIComponent(c.req.param(part) ?? '') || []).join('/')}`,
  ),
)

async function listener() {
  if (!isDev) {
    app.use('*', async (c, next) => {
      await next()
      if (c.res.headers.get('Content-Type')?.startsWith('text/html') === true) {
        // The pages for signing in have their own.
        if (!c.res.headers.has('Content-Security-Policy'))
          c.res.headers.set('Content-Security-Policy', pagePolicy(maps, mayBeFramed(c.req.path)))
        c.res.headers.set('Cache-Control', 'no-cache')
      }
    })
    app.use('/assets/*', async (c, next) => {
      await next()
      if (c.res.ok) c.res.headers.set('Cache-Control', 'public, max-age=31536000, immutable')
    })
    app.get(
      '*',
      serveStatic({
        root: resolve(root, 'dist'),
        // Pages that can be framed have an address of their own. The page works out what to show there.
        rewriteRequestPath: (path) => (mayBeFramed(path) ? '/index.html' : path),
      }),
    )
    return getRequestListener(app.fetch)
  }
  const api = getRequestListener(app.fetch)
  const { createServer: createVite } = await import('vite')
  const vite = await createVite({
    configFile: resolve(root, 'vite.config.ts'),
    // Otherwise it writes a copy of its settings and deletes it, and `node --watch` starts again each time.
    configLoader: 'native',
    server: { middlewareMode: true, hmr: { port: port + 1 } },
  })
  return (request: IncomingMessage, response: ServerResponse) => {
    const isApi = /^\/(?:api|app|v1|mcp|healthz|access|\.well-known)(?:[/?]|$)/.test(request.url ?? '')
    if (isApi) void api(request, response)
    else vite.middlewares(request, response)
  }
}
const server = createServer(await listener())
server.listen(port, host, () => {
  console.log(`Agent Tables is at ${origin}`)
  if (ownerKey !== undefined) console.log(`Sign in with this key: ${ownerKey}`)
})
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    server.close(() => {
      close()
      process.exit(0)
    })
    server.closeAllConnections()
  })

function collector() {
  const url = process.env['KIT_OUTCOME_URL'],
    key = process.env['KIT_OUTCOME_KEY']
  if (!url && !key) return
  if (!url || !key) throw Error('Set both KIT_OUTCOME_URL and KIT_OUTCOME_KEY')
  const target = new URL(url)
  if (
    target.protocol !== 'https:' &&
    !(target.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(target.hostname))
  )
    throw Error('Use a secure outcome collector')
  return async (event: object, signal: AbortSignal) => {
    const result = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify(event),
    })
    await result.body?.cancel()
    if (!result.ok) throw Error('No acknowledgment from the outcome collector')
  }
}
