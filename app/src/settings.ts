/** Everything that this server is told from outside. README.md explains each setting. */
import { bucketFrom } from '@agent-tables/server'
import { Config, Effect, Schema } from 'effect'

/** A setting that is wrong. The message names it, and never says its value. */
export class WrongSetting extends Schema.TaggedError<WrongSetting, { readonly brand: unique symbol }>()(
  'WrongSetting',
  {
    message: Schema.String,
  },
) {}
const wrong = (message: string) => new WrongSetting({ message })

/** Blank is the same as not set. */
const text = (name: string) => Config.String(name).pipe(Config.withDefault(''))
const texts = <const Name extends string>(...names: readonly Name[]) =>
  Config.all(names.map((name) => Config.map(text(name), (said) => [name, said] as const))).pipe(
    Config.map((all) => Object.fromEntries(all) as Record<Name, string>),
  )

/** Who the people are: Agent Access, an app that this is part of, or the one person with the owner key. */
const peopleSettings = texts(
  ...(['AGENT_ACCESS_URL', 'AGENT_ACCESS_ID', 'AGENT_ACCESS_SECRET'] as const),
  ...(['HOST_APP_URL', 'HOST_APP_SECRET', 'OWNER_KEY'] as const),
)
/** Where the contents of files go. Into the database without them. */
const bucketSettings = texts(
  ...(['S3_BUCKET', 'S3_ENDPOINT', 'S3_REGION'] as const),
  ...(['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'] as const),
)
const otherSettings = texts(
  ...(['PORT', 'HOST', 'ORIGIN', 'DATABASE', 'DATABASE_URL', 'DATABASE_POOL', 'SQLITE_FILE'] as const),
  ...(['MAX_FILE_MB', 'MAX_BASE_FILES_MB', 'LINK_SECRET', 'PROXIES', 'SEND_TO', 'SMTP_URL', 'MAIL_FROM'] as const),
  ...(['AI_KEY', 'AI_MODEL', 'AI_URL', 'AI_PER_DAY', 'AI_CREDITS', 'MAP_TILES', 'MAP_CREDIT'] as const),
)

/** A size in megabytes, as bytes. */
const megabytes = (setting: string, said: string, usual: number, most: number) => {
  const size = Number(said || usual)
  return size > 0 && size <= most
    ? Effect.succeed(Math.round(size * 1_000_000))
    : Effect.fail(wrong(`${setting} has to be a number from 1 to ${most}, in megabytes`))
}
const whole = (setting: string, said: string, usual: number, least: 0 | 1) => {
  const number = Number(said || usual)
  return Number.isInteger(number) && number >= least
    ? Effect.succeed(number)
    : Effect.fail(wrong(`${setting} has to be a whole number${least === 1 ? ' from 1' : ', such as 1'}`))
}
/** What a rule of the server says no to by throwing. */
const allowed = <T>(read: () => T) =>
  Effect.try({ try: read, catch: (error) => wrong(error instanceof Error ? error.message : 'A setting is wrong') })
const isLocal = (host: string) => ['127.0.0.1', 'localhost', '::1'].includes(host)

export const readSettings = Effect.gen(function* () {
  const people = yield* peopleSettings,
    files = yield* bucketSettings,
    said = yield* otherSettings
  const port = Number(said.PORT || 4500),
    host = said.HOST || '127.0.0.1',
    bucket = yield* allowed(() => bucketFrom(files))
  const fileLimits = {
    // A database cannot give back a larger one.
    file: yield* megabytes('MAX_FILE_MB', said.MAX_FILE_MB, 25, bucket === undefined ? 200 : 500),
    base: yield* megabytes('MAX_BASE_FILES_MB', said.MAX_BASE_FILES_MB, 1_000, 1_000_000),
  }
  const aiPerDay = yield* whole('AI_PER_DAY', said.AI_PER_DAY, 1_000, 1),
    // Taken from the organization of a base for each answer, where Agent Access counts credits.
    aiCredits = yield* whole('AI_CREDITS', said.AI_CREDITS, 0, 0),
    // How many stand in front, so that tries and uploads are counted for each visitor and not for the proxy.
    proxies = yield* whole('PROXIES', said.PROXIES, 0, 0)
  if ((said.SMTP_URL === '') !== (said.MAIL_FROM === ''))
    return yield* wrong('Set both SMTP_URL and MAIL_FROM, or neither')
  if (said.LINK_SECRET !== '' && said.LINK_SECRET.length < 32)
    return yield* wrong('LINK_SECRET needs at least 32 letters')
  const pool = yield* whole('DATABASE_POOL', said.DATABASE_POOL, 5, 1)
  return {
    ...{ port, host, origin: said.ORIGIN || `http://localhost:${port}` },
    people,
    /** On your own computer it starts without any setting, with a key that only this computer shows. */
    makesOwnerKey:
      isLocal(host) && people.AGENT_ACCESS_URL === '' && people.HOST_APP_URL === '' && people.OWNER_KEY === '',
    /** Where the data is without a server, and what is kept beside it. Undefined is the usual place. */
    folder: said.DATABASE || undefined,
    database: { url: said.DATABASE_URL || undefined, pool, sqliteFile: said.SQLITE_FILE || undefined },
    ...{ bucket, fileLimits, proxies },
    /** Pictures for maps. `readMaps` says whether they can be used. */
    map: { tiles: said.MAP_TILES, credit: said.MAP_CREDIT },
    /** What addresses of shared views are made with. Undefined for one that is kept beside the database. */
    linkSecret: said.LINK_SECRET || undefined,
    /** Hosts that workflows may send records to, such as SEND_TO=hooks.example.com,localhost:9000 */
    sendTo: said.SEND_TO.split(',')
      .map((one) => one.trim())
      .filter((one) => one !== ''),
    /** The mail server for emails of workflows, such as SMTP_URL=smtps://user:password@smtp.example.com. */
    mail: said.SMTP_URL === '' ? undefined : { url: said.SMTP_URL, from: said.MAIL_FROM },
    /** Writes AI fields. Without a key there are none to run, and everything else works. */
    ai:
      said.AI_KEY === ''
        ? undefined
        : { key: said.AI_KEY, model: said.AI_MODEL || undefined, url: said.AI_URL || undefined },
    ...{ aiPerDay, aiCredits },
  }
})
