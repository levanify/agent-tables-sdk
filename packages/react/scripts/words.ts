// Writes every text of the interface to en.json, which is what translators start from. Run it with "pnpm words"
// after a change of a text.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { languages } from '../src/words/languages.ts'
import { collect } from './collect.ts'

const { words, problems } = collect(),
  keys = Object.keys(words)
const fileOf = (language: string) => fileURLToPath(new URL(`../src/words/${language}.json`, import.meta.url))
for (const problem of problems) console.error(problem)
if (problems.length > 0) process.exit(1)
writeFileSync(fileOf('en'), `${JSON.stringify(words, null, 2)}\n`)
console.info(`en.json: ${keys.length} texts`)
for (const { id } of languages) {
  if (id === 'en') continue
  const has = JSON.parse(readFileSync(fileOf(id), 'utf8')) as object,
    missing = keys.filter((key) => !(key in has)).length,
    gone = Object.keys(has).filter((key) => !(key in words))
  console.info(`${id}.json: ${missing} missing${gone.length === 0 ? '' : `, no longer used: ${gone.join(' | ')}`}`)
}
