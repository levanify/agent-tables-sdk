/** What this server makes for itself once and keeps beside the database, for its owner's eyes only. */
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** The text in this file. A new one is written into it first if there is none. */
function keptIn(file: string, text: string): string {
  try {
    writeFileSync(file, text, { mode: 0o600, flag: 'wx' })
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
  }
  return readFileSync(file, 'utf8').trim()
}
/** What addresses of shared views are made with, if LINK_SECRET does not say. It is beside the database and not in it. */
export function linkSecretBeside(database: string): string {
  const file = `${database}.key`,
    secret = keptIn(file, randomBytes(32).toString('base64url'))
  if (secret.length < 32) throw new Error(`${file} has no secret in it. Delete it to get a new one`)
  return secret
}
/** Signs in the one person who has this computer. */
export const ownerKeyBeside = (database: string) =>
  keptIn(join(dirname(database), 'owner-key'), `${randomBytes(18).toString('base64url')}\n`)
