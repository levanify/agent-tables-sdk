import { mkdirSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { dirname, resolve } from 'node:path'
import { createTables } from '@agent-tables/server'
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

mkdirSync(dirname(database), { recursive: true })
const { app, close } = createTables({ database, origin, sendTo })

const policy =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"

async function listener() {
  if (!isDev) {
    app.use('*', async (c, next) => {
      await next()
      if (c.res.headers.get('Content-Type')?.startsWith('text/html') === true) {
        c.res.headers.set('Content-Security-Policy', policy)
        c.res.headers.set('Cache-Control', 'no-cache')
      }
    })
    app.use('/assets/*', async (c, next) => {
      await next()
      if (c.res.ok) c.res.headers.set('Cache-Control', 'public, max-age=31536000, immutable')
    })
    app.get('*', serveStatic({ root: resolve(root, 'dist') }))
    return getRequestListener(app.fetch)
  }
  const api = getRequestListener(app.fetch)
  const { createServer: createVite } = await import('vite')
  const vite = await createVite({
    configFile: resolve(root, 'vite.config.ts'),
    server: { middlewareMode: true, hmr: { port: port + 1 } },
  })
  return (request: IncomingMessage, response: ServerResponse) => {
    const isApi = /^\/(?:api|v1|mcp|healthz)(?:[/?]|$)/.test(request.url ?? '')
    if (isApi) void api(request, response)
    else vite.middlewares(request, response)
  }
}
const server = createServer(await listener())
server.listen(port, host, () => {
  console.log(`Agent Tables is at ${origin}`)
})
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    server.close(() => {
      close()
      process.exit(0)
    })
    server.closeAllConnections()
  })
