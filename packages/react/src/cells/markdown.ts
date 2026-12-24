/** Markdown as plain data. Nothing in it is ever HTML, so what cannot be read stays text. */
export type Inline =
  | string
  | { readonly kind: 'bold' | 'italic' | 'struck'; readonly parts: readonly Inline[] }
  | { readonly kind: 'code'; readonly text: string }
  | { readonly kind: 'link'; readonly to: string; readonly parts: readonly Inline[] }
export interface Item {
  readonly parts: readonly Inline[]
  /** How far it is set in. */
  readonly level: number
  /** Undefined if it has no box to tick. */
  readonly done: boolean | undefined
}
export type Block =
  | { readonly kind: 'heading'; readonly level: number; readonly parts: readonly Inline[] }
  | { readonly kind: 'lines'; readonly lines: readonly (readonly Inline[])[] }
  | { readonly kind: 'list'; readonly numbered: boolean; readonly start: number; readonly items: readonly Item[] }
  | { readonly kind: 'quote'; readonly blocks: readonly Block[] }
  | { readonly kind: 'break' }
  | { readonly kind: 'code'; readonly text: string }

const marks = [
  ['**', 'bold'],
  ['__', 'bold'],
  ['~~', 'struck'],
  ['*', 'italic'],
  ['_', 'italic'],
] as const
const deepest = 8
const bareLink = /https?:\/\/[^\s<>()]{1,2000}/y
/** Links to anything but the web and email stay text. */
export function linkTo(address: string): string | undefined {
  if (!URL.canParse(address)) return undefined
  const { protocol, href } = new URL(address)
  return protocol === 'https:' || protocol === 'http:' || protocol === 'mailto:' ? href : undefined
}

function inline(text: string, depth = 0, isInLink = false): readonly Inline[] {
  const parts: Inline[] = [],
    // Where each sign comes next. Looking again from every letter would take long in a long text.
    next = new Map<string, number>()
  let plain = ''
  const find = (mark: string, from: number): number => {
    const known = next.get(mark)
    if (known !== undefined && (known < 0 || known >= from)) return known
    const at = text.indexOf(mark, from)
    next.set(mark, at)
    return at
  }
  const add = (part: Inline) => {
    if (plain !== '') parts.push(plain)
    plain = ''
    parts.push(part)
  }
  for (let at = 0; at < text.length; ) {
    const letter = text[at] ?? ''
    if (letter === '\\' && /[\\*_`~[\]()#>-]/.test(text[at + 1] ?? '')) {
      plain += text[at + 1]
      at += 2
      continue
    }
    if (letter === '`') {
      const end = find('`', at + 1)
      if (end > at + 1) {
        add({ kind: 'code', text: text.slice(at + 1, end) })
        at = end + 1
        continue
      }
    }
    if (letter === '[' && !isInLink && depth < deepest) {
      const middle = find('](', at + 1),
        end = middle < 0 ? -1 : find(')', middle + 2),
        to = end < 0 || end - middle > 2_002 ? undefined : linkTo(text.slice(middle + 2, end).trim())
      if (to !== undefined) {
        add({ kind: 'link', to, parts: inline(text.slice(at + 1, middle), depth + 1, true) })
        at = end + 1
        continue
      }
    }
    if (letter === 'h' && !isInLink && !/\w/.test(text[at - 1] ?? '')) {
      bareLink.lastIndex = at
      // The full stop after an address ends the sentence.
      const address = bareLink.exec(text)?.[0].replace(/[.,;:!?*_~]{1,10}$/, ''),
        to = address === undefined ? undefined : linkTo(address)
      if (address !== undefined && to !== undefined) {
        add({ kind: 'link', to, parts: [address] })
        at += address.length
        continue
      }
    }
    const mark = depth < deepest ? marks.find(([sign]) => text.startsWith(sign, at)) : undefined
    // In snake_case and 2 * 3 the signs mean themselves.
    if (
      mark !== undefined &&
      /\S/.test(text[at + mark[0].length] ?? '') &&
      !(letter === '_' && /\w/.test(text[at - 1] ?? ''))
    ) {
      const [sign, kind] = mark,
        from = at + sign.length,
        end = find(sign, from + 1)
      if (end > from && /\S/.test(text[end - 1] ?? '')) {
        add({ kind, parts: inline(text.slice(from, end), depth + 1, isInLink) })
        at = end + sign.length
        continue
      }
    }
    plain += letter
    at++
  }
  if (plain !== '') parts.push(plain)
  return parts
}

export function readMarkdown(text: string, depth = 0): readonly Block[] {
  const blocks: Block[] = [],
    lines = text.split(/\r?\n/)
  let paragraph: string[] = [],
    list: (Block & { readonly kind: 'list'; readonly items: Item[] }) | undefined
  const end = () => {
    if (paragraph.length > 0) blocks.push({ kind: 'lines', lines: paragraph.map((line) => inline(line)) })
    paragraph = []
    list = undefined
  }
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at] ?? ''
    if (line.startsWith('```')) {
      end()
      const code: string[] = []
      while (++at < lines.length && !lines[at]?.startsWith('```')) code.push(lines[at] ?? '')
      blocks.push({ kind: 'code', text: code.join('\n') })
      continue
    }
    const heading = /^(#{1,6}) (.*)$/.exec(line)
    if (heading !== null) {
      end()
      blocks.push({ kind: 'heading', level: heading[1]?.length ?? 1, parts: inline(heading[2]?.trim() ?? '') })
      continue
    }
    if (/^ {0,3}(?:(?:- *){3,}|(?:\* *){3,}|(?:_ *){3,})$/.test(line)) {
      end()
      blocks.push({ kind: 'break' })
      continue
    }
    if (line.startsWith('>') && depth < deepest) {
      end()
      const said = [line]
      while (lines[at + 1]?.startsWith('>')) said.push(lines[++at] ?? '')
      const inside = said.map((one) => one.replace(/^> ?/, '')).join('\n')
      blocks.push({ kind: 'quote', blocks: readMarkdown(inside, depth + 1) })
      continue
    }
    const item = /^([ \t]{0,20})(?:([-*+])|(\d{1,9})[.)]) (?:\[([ xX])\] )?(.*)$/.exec(line)
    if (item !== null) {
      const [, before = '', bullet, number, box, rest = ''] = item,
        numbered = bullet === undefined
      const level = Math.min(6, Math.floor(before.replaceAll('\t', '  ').length / 2))
      if (list === undefined || (level === 0 && list.numbered !== numbered)) {
        end()
        list = { kind: 'list', numbered, start: Number(number ?? 1), items: [] }
        blocks.push(list)
      }
      list.items.push({ parts: inline(rest), level, done: box === undefined ? undefined : box !== ' ' })
      continue
    }
    if (line.trim() === '') end()
    else {
      if (list !== undefined) end()
      paragraph.push(line)
    }
  }
  end()
  return blocks
}

const said = (parts: readonly Inline[]): string =>
  parts.map((part) => (typeof part === 'string' ? part : part.kind === 'code' ? part.text : said(part.parts))).join('')
const shownIn = (blocks: readonly Block[]): readonly string[] =>
  blocks.flatMap((block): readonly string[] => {
    switch (block.kind) {
      case 'code':
        return [block.text]
      case 'heading':
        return [said(block.parts)]
      case 'lines':
        return block.lines.map(said)
      case 'list':
        return block.items.map(({ parts, done }) => `${done === undefined ? '' : done ? '☑ ' : '☐ '}${said(parts)}`)
      case 'quote':
        return shownIn(block.blocks)
      default:
        return []
    }
  })
/** The words without the marks, for a cell that has room for one line. */
export const plainMarkdown = (text: string): string => shownIn(readMarkdown(text.slice(0, 500))).join(' ')
