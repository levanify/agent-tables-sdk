import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>

export const newId = (prefix: string): string => prefix + randomBytes(12).toString('hex')
export const newToken = (): string => randomBytes(32).toString('base64url')
/** Only this is stored, so a copy of the database lets nobody in. */
export const printOf = (token: string): string => createHash('sha256').update(token).digest('hex')

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await derive(password.normalize('NFKC'), salt, 32)).toString('hex')}`
}
export async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [salt = '', hash = ''] = stored.split(':')
  const found = await derive(password.normalize('NFKC'), Buffer.from(salt, 'hex'), 32)
  return timingSafeEqual(found, Buffer.from(hash, 'hex'))
}
