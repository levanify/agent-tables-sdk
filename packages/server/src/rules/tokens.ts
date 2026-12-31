import { createHash, randomBytes } from 'node:crypto'

export const newId = (prefix: string): string => prefix + randomBytes(12).toString('hex')
export const newToken = (): string => randomBytes(32).toString('base64url')
/** Only this is stored, so a copy of the database lets nobody in. */
export const printOf = (token: string): string => createHash('sha256').update(token).digest('hex')
