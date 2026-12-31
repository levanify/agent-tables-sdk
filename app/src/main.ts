/** The server of its own: with the page that was built, or with `--dev` beside the page from its sources. */
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { readPeople } from '@agent-access/client'
import type { App } from '@agent-kit/product/effect'
import { runProduct, serve } from '@agent-kit/product/effect/node'
import { claude, type MapTiles, openStore, peopleOf, readMaps, smtpMail } from '@agent-tables/server'
import { tablesApp, tablesLayer } from '@agent-tables/server/effect'
import { Console, Context, Effect, Layer } from 'effect'
import { linkSecretBeside, ownerKeyBeside } from './kept.ts'
import { pageFiles } from './page-files.ts'
import { readSettings, WrongSetting } from './settings.ts'

const isDev = process.argv.includes('--dev'),
  root = resolve(import.meta.dirname, '..')

/** What the part that listens has to know. */
class Start extends Context.Service<
  Start,
  Pick<Effect.Success<typeof readSettings>, 'port' | 'host' | 'origin'> & {
    readonly maps: MapTiles | undefined
    /** Only if it was made here. */
    readonly ownerKey: string | undefined
  }
>()('tables/Start') {}

/** What does not work here is about a setting, and says which. */
const sayWhy = (error: unknown) => new WrongSetting({ message: error instanceof Error ? error.message : String(error) })

/** They close after the server has given its last answer. */
const services = Layer.unwrap(
  Effect.gen(function* () {
    const { people, makesOwnerKey, folder, database, linkSecret, mail, ai, map, ...settings } = yield* readSettings,
      { port, host, origin } = settings,
      place = resolve(folder ?? resolve(root, '../.local/tables.db'))
    const { maps, ownerKey, known, secret } = yield* Effect.try({
      try: () => {
        const maps = readMaps(map.tiles, map.credit)
        mkdirSync(dirname(place), { recursive: true })
        const made = makesOwnerKey ? ownerKeyBeside(place) : undefined
        return {
          maps,
          ownerKey: made,
          known: readPeople(made === undefined ? people : { ...people, OWNER_KEY: made }, peopleOf(origin)),
          secret: linkSecret ?? linkSecretBeside(place),
        }
      },
      catch: sayWhy,
    })
    const saved = yield* Effect.tryPromise({
      try: () => openStore({ ...database, url: database.url ?? place }),
      catch: sayWhy,
    })
    return Layer.merge(
      tablesLayer({
        ...settings,
        maps,
        people: known,
        database: saved,
        mail: mail && smtpMail(mail.url, mail.from),
        ai: ai && claude(ai),
        secret,
      }),
      Layer.succeed(Start, { port, host, maps, origin, ownerKey }),
    )
  }),
)

/** Vite answers at the address that people open, and hands on what is for the server. */
const beside = Effect.fnUntraced(function* (api: number, { port, host }: Start['Service']) {
  const { createServer } = yield* Effect.promise(() => import('vite'))
  const vite = yield* Effect.acquireRelease(
    Effect.promise(() =>
      createServer({
        configFile: resolve(root, 'vite.config.ts'),
        // Otherwise it writes a copy of its settings and deletes it, and `node --watch` starts again each time.
        configLoader: 'native',
        server: {
          ...{ port, host, strictPort: true },
          proxy: { '^/(?:api|app|v1|mcp|healthz|access|\\.well-known)(?:[/?]|$)': `http://127.0.0.1:${api}` },
        },
      }),
    ),
    (made) => Effect.promise(() => made.close()),
  )
  yield* Effect.promise(() => vite.listen())
})
/** A text says its type as it always did here. A `Response` leaves out the space. */
const spaced = <R>({ after, ...app }: App<R>): App<R> => ({
  ...app,
  after: (response, ask) => {
    const said = after?.(response, ask) ?? response
    if (said.headers.get('Content-Type') === 'text/plain;charset=UTF-8')
      said.headers.set('Content-Type', 'text/plain; charset=UTF-8')
    return said
  },
})
const listening = Effect.gen(function* () {
  const start = yield* Start,
    { port, host, origin, ownerKey, maps } = start,
    at = new URL(origin).origin
  if (isDev) yield* beside((yield* serve(spaced(tablesApp(at)), { port: 0, host: '127.0.0.1' })).port, start)
  else yield* serve(spaced(tablesApp(at, pageFiles(resolve(root, 'dist'), maps))), { port, host })
  // In one piece, so that who waits for the address has the key with it.
  const key = ownerKey === undefined ? [] : [`Sign in with this key: ${ownerKey}`]
  yield* Console.log([`Agent Tables is at ${origin}`, ...key].join('\n'))
})
// The last answers get five seconds, and then what still goes on, such as an email, gets ten.
runProduct(listening, services, { longestStop: '16 seconds', logs: 'whole' })
