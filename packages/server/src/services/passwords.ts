/** Passwords of forms and shared views. Only a hash is kept. */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { Effect } from 'effect'

const derive = (password: string, salt: Buffer): Effect.Effect<Buffer> =>
  Effect.callback((resume) => {
    scrypt(password.normalize('NFKC'), salt, 32, (error, key) =>
      resume(error === null ? Effect.succeed(key) : Effect.die(error)),
    )
  })

export const hashPassword = Effect.fnUntraced(function* (password: string) {
  const salt = yield* Effect.sync(() => randomBytes(16))
  return `${salt.toString('hex')}:${(yield* derive(password, salt)).toString('hex')}`
})
export const passwordMatches = Effect.fnUntraced(function* (password: string, stored: string) {
  const [salt = '', hash = ''] = stored.split(':')
  return timingSafeEqual(yield* derive(password, Buffer.from(salt, 'hex')), Buffer.from(hash, 'hex'))
})
