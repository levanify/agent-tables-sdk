import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseAst } from 'vitest/node'
import type { Words } from '../src/words/say.ts'
import { heard } from './heard.ts'

const root = fileURLToPath(new URL('../../..', import.meta.url))
/** What people see of these. The other attributes hold names for the code. */
const seen = new Set(['says', 'title', 'label', 'placeholder', 'hint', 'alt', 'aria-label', 'aria-description'])
/** Names, code and examples that are the same in every language. */
const asTheyAre =
  /^(Agent Tables|Claude|Claude Code|JavaScript|INV-|https:\/\/.*)$|^[^\p{L}]*$|^(?=.*[{}()=]).*(\{Code\}|\{Price\})/u
/** Extensions are written by others too. This one is the example of the guide, in plain English. */
const skipped = /\.test\.ts$|example\.tsx$/

interface Node {
  readonly type: string
  readonly start: number
  readonly [part: string]: unknown
}
const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && 'type' in value
const textOf = (node: unknown): string | undefined =>
  isNode(node) && node.type === 'Literal' && typeof node.value === 'string' ? node.value : undefined

/** Finds the texts in one file, and what would keep them from being translated. */
export function textsIn(code: string, file: string, words: Map<string, Words[string]>): readonly string[] {
  const problems: string[] = []
  const wrong = (node: Node, why: string) =>
    problems.push(`${file}:${code.slice(0, node.start).split('\n').length} ${why}`)
  const add = (node: Node, many: string, one?: string) => {
    const before = words.get(many),
      now = one === undefined ? many : { one, other: many }
    if (before !== undefined && JSON.stringify(before) !== JSON.stringify(now))
      wrong(node, `“${many}” is there already with another text for one`)
    words.set(many, now)
  }
  const walk = (node: Node, isLate: boolean): void => {
    const name = isNode(node.callee) ? node.callee.name : undefined
    if (node.type === 'CallExpression' && (name === 'say' || name === 'sayCount')) {
      const given = node.arguments as readonly unknown[],
        texts = (name === 'say' ? given.slice(0, 1) : given.slice(1, 3)).map(textOf),
        many = texts.at(-1)
      if (many === undefined || texts.includes(undefined)) wrong(node, `${name} needs its text as a plain string`)
      else add(node, many, name === 'say' ? undefined : texts[0])
      if (!isLate) wrong(node, `${name} runs before the language is known. Call it inside a function`)
    }
    const bare =
      node.type === 'JSXText'
        ? String(node.value).trim()
        : node.type === 'JSXAttribute' && seen.has(String((node.name as Node).name))
          ? textOf(node.value)
          : undefined
    if (bare !== undefined && !asTheyAre.test(bare)) wrong(node, `“${bare}” is not said through say`)
    const isInside = isLate || /Function|^PropertyDefinition$/.test(node.type)
    for (const part of Object.values(node).flat()) if (isNode(part)) walk(part, isInside)
  }
  walk(parseAst(code, { lang: file.endsWith('x') ? 'tsx' : 'ts' }) as unknown as Node, false)
  return problems
}
/** Every text of the interface in the shape of a word list, in English, and what is wrong with how it is said. */
export function collect(): { readonly words: Words; readonly problems: readonly string[] } {
  const words = new Map<string, Words[string]>(heard.map((text) => [text, text]))
  const problems = globSync(['packages/react/src/**/*.{ts,tsx}', 'app/src/**/*.{ts,tsx}'], { cwd: root })
    .filter((file) => !skipped.test(file))
    .toSorted()
    .flatMap((file) => textsIn(readFileSync(join(root, file), 'utf8'), file, words))
  return { words: Object.fromEntries([...words].toSorted(([a], [b]) => (a < b ? -1 : 1))), problems }
}
