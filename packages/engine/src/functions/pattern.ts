/*
 * Regular expressions as in RE2, which is what Airtable has. The one in JavaScript goes back and tries again,
 * so a pattern such as (a+)+$ can hold up the server for hours. This one reads the text once and follows every
 * way to read it at the same time, so its work is at most the size of the pattern times the length of the text.
 */

/** Steps that the patterns of one cell may still take. */
export interface Effort {
  left: number
}
/** Where the whole and each pair of brackets start and end, with -1 for brackets that found nothing. */
export type Found = ArrayLike<number>
export interface Pattern {
  /** About how many steps it has. */
  readonly size: number
  /**
   * Finds the first part of the text, from a place on, that fits. It keeps this many pairs of places: none to know
   * only whether there is one, 1 for the whole and up to 9 more for brackets.
   */
  readonly find: (text: string, from: number, pairs: number, effort: Effort) => Found | undefined | 'too much'
}

const longestPattern = 500
const mostSteps = 4_000
const mostPairs = 10
const lastLetter = 0x10ffff

/** Letters from one to another, or a Unicode kind such as \p{L}, which reads one letter only. */
type Letters = readonly [number, number] | RegExp
interface OneOf {
  readonly not: boolean
  readonly items: readonly Letters[]
}
/** The same, ready to be asked. */
interface Asked extends OneOf {
  /** Which of the first 128 letters fit, once asked: 1 does and 2 does not. */
  readonly known: Uint8Array
  /** What it takes to ask about any other letter. */
  readonly cost: number
}
type Edge = 'start' | 'end' | 'word' | 'inside'
type Node =
  | { readonly kind: 'one'; readonly of: OneOf }
  | { readonly kind: 'edge'; readonly edge: Edge }
  | { readonly kind: 'all'; readonly nodes: readonly Node[] }
  | { readonly kind: 'any'; readonly nodes: readonly Node[] }
  | {
      readonly kind: 'repeat'
      readonly node: Node
      readonly least: number
      readonly most: number
      readonly lazy: boolean
    }
  | { readonly kind: 'group'; readonly node: Node; readonly index: number }
type Step =
  | { readonly kind: 'one'; readonly of: OneOf }
  | { readonly kind: 'edge'; readonly edge: Edge }
  | { readonly kind: 'fork'; first: number; second: number }
  | { readonly kind: 'jump'; to: number }
  | { readonly kind: 'mark'; readonly at: number }
  | { readonly kind: 'done' }

const digits: readonly Letters[] = [[48, 57]]
const words: readonly Letters[] = [
  [48, 57],
  [65, 90],
  [95, 95],
  [97, 122],
]
const spaces: readonly Letters[] = [
  [9, 10],
  [12, 13],
  [32, 32],
]
const others = (items: readonly Letters[]): readonly Letters[] => {
  const made: Letters[] = []
  let from = 0
  for (const [low, high] of items as readonly (readonly [number, number])[]) {
    made.push([from, low - 1])
    from = high + 1
  }
  return [...made, [from, lastLetter]]
}
const kindsOfLetters: Readonly<Record<string, readonly Letters[]>> = {
  d: digits,
  D: others(digits),
  w: words,
  W: others(words),
  s: spaces,
  S: others(spaces),
}
/** Unicode kinds that were asked for, such as L. There are some hundreds. */
const named = new Map<string, RegExp>()
const signs: Readonly<Record<string, number>> = { n: 10, t: 9, r: 13, f: 12, v: 11, a: 7 }

function read(pattern: string) {
  const flags = /^\(\?([ims]+)\)/.exec(pattern),
    has = (flag: string) => flags?.[1]?.includes(flag) === true
  let at = flags?.[0].length ?? 0,
    groups = 0,
    problem: string | undefined
  const nothing: Node = { kind: 'all', nodes: [] }
  const wrong = (message: string): Node => {
    problem ??= message
    at = pattern.length
    return nothing
  }
  const takes = (sign: string): boolean => {
    if (!pattern.startsWith(sign, at)) return false
    at += sign.length
    return true
  }
  const letter = (): number => {
    const code = pattern.codePointAt(at) ?? 0
    at += code > 0xffff ? 2 : 1
    return code
  }
  const one = (items: readonly Letters[], not = false): Node => ({ kind: 'one', of: { not, items } })
  /** What comes after a backslash, inside and outside square brackets. */
  function escaped(): readonly Letters[] {
    if (at >= pattern.length) {
      wrong('The pattern ends with a \\')
      return []
    }
    const sign = String.fromCodePoint(letter()),
      known = Object.hasOwn(kindsOfLetters, sign) ? kindsOfLetters[sign] : undefined
    if (known !== undefined) return known
    if (sign === 'p' || sign === 'P') {
      const name = /^(?:\{(\w{1,40})\}|([A-Z]))/.exec(pattern.slice(at, at + 42))
      at += name?.[0].length ?? 0
      for (const key of [name?.[1] ?? name?.[2], `Script=${name?.[1]}`])
        try {
          const known = named.get(sign + key) ?? new RegExp(`^\\${sign}{${key}}$`, 'u')
          named.set(sign + key, known)
          return [known]
        } catch {
          // Not a name of this sort, so the next one is tried.
        }
      wrong('The pattern has an unknown name after \\p')
      return []
    }
    if (sign === 'x') {
      const code = /^(?:([\da-f]{2})|\{([\da-f]{1,6})\})/i.exec(pattern.slice(at, at + 8)),
        number = Number.parseInt(code?.[1] ?? code?.[2] ?? '', 16)
      at += code?.[0].length ?? 0
      if (number <= lastLetter) return [[number, number]]
    } else if (Object.hasOwn(signs, sign)) return [[signs[sign] ?? 0, signs[sign] ?? 0]]
    else if (!/[A-Za-z0-9]/.test(sign)) return [[sign.codePointAt(0) ?? 0, sign.codePointAt(0) ?? 0]]
    wrong(
      /[1-9]/.test(sign)
        ? 'A pattern cannot look back at what its brackets found'
        : `The pattern has an unknown \\${sign}`,
    )
    return []
  }
  function brackets(): Node {
    const not = takes('^'),
      items: Letters[] = []
    for (let isFirst = true; isFirst || !takes(']'); isFirst = false) {
      if (at >= pattern.length) return wrong('A [ in the pattern is not closed')
      if (pattern.startsWith('[:', at)) return wrong('Write \\d, \\w or \\p{L} in the pattern, not [:names:]')
      const single = (): readonly Letters[] => {
        if (takes('\\')) return escaped()
        const code = letter()
        return [[code, code]]
      }
      const [low, ...more] = single()
      if (low === undefined) return nothing
      const isRange = pattern[at] === '-' && at + 1 < pattern.length && pattern[at + 1] !== ']'
      if (!isRange || low instanceof RegExp || low[0] !== low[1] || more.length > 0) {
        items.push(low, ...more)
        continue
      }
      at++
      const [high, ...rest] = single()
      if (high === undefined) return nothing
      if (high instanceof RegExp || high[0] !== high[1] || rest.length > 0 || high[0] < low[0])
        return wrong('A range in the pattern goes the wrong way')
      items.push([low[0], high[0]])
    }
    return one(items, not)
  }
  function atom(): Node {
    if (!'([.^$\\*+?'.includes(pattern[at] ?? '')) {
      const code = letter()
      return one([[code, code]])
    }
    if (takes('(')) {
      if (/^\?(?:[=!]|<[=!])/.test(pattern.slice(at, at + 3))) return wrong('A pattern cannot look ahead or behind')
      const isPlain = takes('?:')
      const name = isPlain ? null : /^\?P?<\w{1,40}>/.exec(pattern.slice(at, at + 45))
      at += name?.[0].length ?? 0
      if (pattern[at] === '?') return wrong('The pattern has an unknown (?. Flags such as (?i) go at the start')
      const index = isPlain ? undefined : ++groups,
        node = any()
      if (!takes(')')) return wrong('A bracket in the pattern is not closed')
      return index === undefined ? node : { kind: 'group', node, index }
    }
    if (takes('[')) return brackets()
    if (takes('.')) return one(has('s') ? [] : [[10, 10]], true)
    if (takes('^') || takes('\\A')) return { kind: 'edge', edge: 'start' }
    if (takes('$') || takes('\\z')) return { kind: 'edge', edge: 'end' }
    if (takes('\\b')) return { kind: 'edge', edge: 'word' }
    if (takes('\\B')) return { kind: 'edge', edge: 'inside' }
    if (takes('\\')) return one(escaped())
    return wrong(`There is nothing before the ${pattern[at]} in the pattern`)
  }
  function repeated(): Node {
    const node = atom()
    if (!'*+?{'.includes(pattern[at] ?? ' ')) return node
    const count = /^(?:[*+?]|\{(\d{1,4})(,(\d{1,4})?)?\})/.exec(pattern.slice(at, at + 12))
    if (count === null) return node
    at += count[0].length
    const [sign, few, comma, many] = count,
      least = few !== undefined ? Number(few) : sign === '+' ? 1 : 0,
      most =
        sign === '?'
          ? 1
          : many !== undefined
            ? Number(many)
            : few !== undefined && comma === undefined
              ? least
              : Number.POSITIVE_INFINITY
    const lazy = takes('?')
    if (/^(?:[*+?]|\{\d{1,4}(?:,\d{0,4})?\})/.test(pattern.slice(at, at + 12)))
      return wrong('The pattern repeats a repeat')
    return most < least
      ? wrong('A repeat in the pattern ends before it starts')
      : { kind: 'repeat', node, least, most, lazy }
  }
  function any(): Node {
    const nodes: Node[] = []
    do {
      const all: Node[] = []
      while (at < pattern.length && pattern[at] !== '|' && pattern[at] !== ')') all.push(repeated())
      nodes.push(all.length === 1 && all[0] !== undefined ? all[0] : { kind: 'all', nodes: all })
    } while (takes('|'))
    return nodes.length === 1 && nodes[0] !== undefined ? nodes[0] : { kind: 'any', nodes }
  }
  const node = any()
  if (problem === undefined && at < pattern.length) wrong('The pattern closes a bracket that is not open')
  return { node, problem, anyCase: has('i'), byLine: has('m') }
}

/** At least as many steps as a part takes. Repeating nothing counts too, because going through it takes time. */
function sizeOf(node: Node): number {
  switch (node.kind) {
    case 'one':
    case 'edge':
      return 1
    case 'group':
      return sizeOf(node.node) + 2
    case 'all':
      return node.nodes.reduce((total, part) => total + sizeOf(part), 1)
    case 'any':
      return node.nodes.reduce((total, part) => total + sizeOf(part) + 2, 1)
    case 'repeat': {
      const { least, most } = node,
        size = sizeOf(node.node)
      return 1 + least * size + (most === Number.POSITIVE_INFINITY ? size + 2 : (most - least) * (size + 1))
    }
  }
}
function stepsOf(whole: Node): readonly Step[] {
  const steps: Step[] = []
  const add = (step: Step) => steps.push(step) - 1
  function put(node: Node): void {
    switch (node.kind) {
      case 'one':
      case 'edge':
        add(node)
        return
      case 'all':
        for (const one of node.nodes) put(one)
        return
      case 'group':
        add({ kind: 'mark', at: node.index * 2 })
        put(node.node)
        add({ kind: 'mark', at: node.index * 2 + 1 })
        return
      case 'any': {
        const ends: { to: number }[] = []
        for (const [at, one] of node.nodes.entries()) {
          if (at === node.nodes.length - 1) put(one)
          else {
            const fork = { kind: 'fork' as const, first: steps.length + 1, second: 0 },
              end = { kind: 'jump' as const, to: 0 }
            add(fork)
            put(one)
            add(end)
            ends.push(end)
            fork.second = steps.length
          }
        }
        for (const end of ends) end.to = steps.length
        return
      }
      case 'repeat': {
        const { least, most, lazy } = node
        // The way it is written first is tried first: many for a*, few for a*?.
        const forkTo = (inside: number) => {
          const fork = { kind: 'fork' as const, first: inside, second: inside }
          add(fork)
          return (after: number) => {
            if (lazy) fork.first = after
            else fork.second = after
          }
        }
        for (let count = 0; count < least; count++) put(node.node)
        if (most === Number.POSITIVE_INFINITY) {
          const back = steps.length,
            leave = forkTo(back + 1)
          put(node.node)
          add({ kind: 'jump', to: back })
          leave(steps.length)
          return
        }
        const leaves: ((after: number) => void)[] = []
        for (let count = least; count < most; count++) {
          leaves.push(forkTo(steps.length + 1))
          put(node.node)
        }
        for (const leave of leaves) leave(steps.length)
      }
    }
  }
  add({ kind: 'mark', at: 0 })
  put(whole)
  add({ kind: 'mark', at: 1 })
  add({ kind: 'done' })
  return steps
}

const isWord = (code: number): boolean =>
  (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || code === 95 || (code >= 97 && code <= 122)
/** Much faster than codePointAt on text that was just put together. */
function letterAt(text: string, at: number): number {
  const code = text.charCodeAt(at)
  return code >= 0xd800 && code < 0xdc00 ? (text.codePointAt(at) ?? code) : code
}
const isIn = (items: readonly Letters[], code: number): boolean =>
  items.some((item) =>
    item instanceof RegExp ? item.test(String.fromCodePoint(code)) : code >= item[0] && code <= item[1],
  )
const costOf = (items: readonly Letters[], anyCase: boolean): number =>
  1 + (items.reduce((total, item) => total + (item instanceof RegExp ? 32 : 1), anyCase ? 32 : 0) >> 2)

const [one, edge, fork, jump, mark, done] = [0, 1, 2, 3, 4, 5]
const kindNumbers: Readonly<Record<Step['kind'], number>> = { one, edge, fork, jump, mark, done }
/**
 * The ways that are open at one letter: the step each is at and the places it marked, in the order in which they
 * are preferred. All patterns share these, because only one is at work at a time.
 */
const room = mostSteps + 10
const waysOf = () => ({ count: 0, at: new Int32Array(room), marks: new Int32Array(room * mostPairs * 2) })
type Ways = ReturnType<typeof waysOf>
let ways = waysOf(),
  next = waysOf()
/** The letter at which each step was last reached. A step counts once for each, which is what keeps this fast. */
const reached = new Int32Array(room)
let letter = 0
/** Steps still to follow, and marks to take back before that: the place, and the mark as a number below 0. */
const open = new Int32Array(room * 4)
const marks = new Int32Array(mostPairs * 2)
const best = new Int32Array(mostPairs * 2)

function finder(steps: readonly Step[], anyCase: boolean, byLine: boolean): Pattern['find'] {
  const kinds = Uint8Array.from(steps, ({ kind }) => kindNumbers[kind]),
    /** Where a fork goes first and a jump goes, and what a mark marks. */
    first = Int32Array.from(steps, (step) =>
      step.kind === 'fork' ? step.first : step.kind === 'jump' ? step.to : step.kind === 'mark' ? step.at : 0,
    ),
    second = Int32Array.from(steps, (step) => (step.kind === 'fork' ? step.second : 0)),
    edges = steps.map((step) => (step.kind === 'edge' ? step.edge : undefined))
  // A part that is repeated has the same letters every time.
  const same = new Map<OneOf, Asked>()
  const asked = steps.map((step) => {
    if (step.kind !== 'one') return undefined
    let found = same.get(step.of)
    if (found === undefined) {
      found = { ...step.of, known: new Uint8Array(128), cost: costOf(step.of.items, anyCase) }
      same.set(step.of, found)
    }
    return found
  })
  const asks = ({ not, items }: OneOf, code: number): boolean => {
    if (isIn(items, code)) return !not
    if (!anyCase) return not
    const text = String.fromCodePoint(code)
    return [text.toLowerCase(), text.toUpperCase()].some((other) => isIn(items, other.codePointAt(0) ?? 0)) !== not
  }
  const fits = (of: Asked, code: number): boolean => {
    if (code >= 128) return asks(of, code)
    const known = of.known[code]
    if (known !== 0) return known === 1
    const does = asks(of, code)
    of.known[code] = does ? 1 : 2
    return does
  }
  const isAt = (edge: Edge | undefined, text: string, at: number): boolean => {
    if (edge === 'start') return at === 0 || (byLine && text.charCodeAt(at - 1) === 10)
    if (edge === 'end') return at === text.length || (byLine && text.charCodeAt(at) === 10)
    return (isWord(text.charCodeAt(at - 1)) !== isWord(text.charCodeAt(at))) === (edge === 'word')
  }
  // Every find starts with one of these letters, if it is worth asking.
  const starts = startsOf(steps, asked),
    isAnchored = !byLine && steps[1]?.kind === 'edge' && steps[1].edge === 'start'

  /** Follows every step that takes no letter, and gives how many there were. */
  function follow(into: Ways, start: number, text: string, at: number, size: number): number {
    let count = 0,
      openCount = 0,
      place = start
    for (;;) {
      while (place >= 0 && reached[place] !== letter) {
        reached[place] = letter
        count++
        const kind = kinds[place]
        if (kind === fork) {
          open[openCount++] = second[place] ?? 0
          place = first[place] ?? 0
        } else if (kind === jump) place = first[place] ?? 0
        else if (kind === mark) {
          const which = first[place] ?? 0
          if (which < size) {
            open[openCount++] = marks[which] ?? -1
            open[openCount++] = -1 - which
            marks[which] = at
          }
          place++
        } else if (kind === edge) place = isAt(edges[place], text, at) ? place + 1 : -1
        else {
          into.at[into.count] = place
          for (let which = 0; which < size; which++) into.marks[into.count * size + which] = marks[which] ?? -1
          into.count++
          count += size >> 2
          place = -1
        }
      }
      if (openCount === 0) return count
      place = open[--openCount] ?? 0
      if (place < 0) {
        marks[-1 - place] = open[--openCount] ?? -1
        place = -1
      }
    }
  }
  return (text, from, pairs, effort) => {
    const size = Math.min(pairs, mostPairs) * 2
    // Numbers of letters are never used twice, so nothing has to be wiped before the next text.
    if (letter > 2 ** 30) {
      letter = 0
      reached.fill(0)
    }
    letter++
    marks.fill(-1)
    ways.count = 0
    let isFound = false,
      left = effort.left - 8
    for (let at = from; left >= 0; ) {
      let code = at < text.length ? letterAt(text, at) : -1
      if (!isFound && !(isAnchored && at > 0)) {
        if (ways.count === 0 && starts !== undefined) {
          while (code >= 0 && !starts.some((of) => fits(of, code)) && left >= 0) {
            left--
            at += code > 0xffff ? 2 : 1
            code = at < text.length ? letterAt(text, at) : -1
          }
          if (code < 0) break
        }
        left -= follow(ways, 0, text, at, size)
      }
      if (ways.count === 0 && (isFound || code < 0 || isAnchored)) break
      const after = at + (code > 0xffff ? 2 : 1)
      letter++
      next.count = 0
      for (let way = 0; way < ways.count; way++) {
        const place = ways.at[way] ?? 0,
          of = asked[place]
        if (of === undefined) {
          isFound = true
          for (let which = 0; which < size; which++) best[which] = ways.marks[way * size + which] ?? -1
          // The ways behind this one are preferred less.
          break
        }
        left -= code < 128 ? 1 : of.cost
        if (code < 0 || !fits(of, code)) continue
        for (let which = 0; which < size; which++) marks[which] = ways.marks[way * size + which] ?? -1
        left -= follow(next, place + 1, text, after, size)
      }
      marks.fill(-1)
      if (code < 0 || (isFound && size === 0)) break
      ;[ways, next] = [next, ways]
      at = after
    }
    effort.left = left
    return left < 0 ? 'too much' : isFound ? best.slice(0, size) : undefined
  }
}
/** The letters that a find can start with. Undefined if it can be empty, or if asking takes longer than trying. */
function startsOf(steps: readonly Step[], asked: readonly (Asked | undefined)[]): readonly Asked[] | undefined {
  const seen = new Set<number>(),
    left = [0],
    found = new Set<Asked>()
  for (let place = left.pop(); place !== undefined; place = left.pop()) {
    const step = steps[place],
      of = asked[place]
    if (step === undefined || seen.has(place)) continue
    seen.add(place)
    if (of !== undefined) found.add(of)
    else if (step.kind === 'done') return undefined
    else if (step.kind === 'fork') left.push(step.first, step.second)
    else left.push(step.kind === 'jump' ? step.to : place + 1)
  }
  return [...found].reduce((total, { cost }) => total + cost, 0) > 4 ? undefined : [...found]
}

/** Patterns ready for use, until they have too many steps together. */
const finders = new Map<Pattern, Pattern['find']>()
let stepsKept = 0
/** Reads a pattern, or says what is wrong with it. */
export function readPattern(pattern: string): Pattern | string {
  if (pattern.length > longestPattern) return `A pattern has at most ${longestPattern} letters`
  const { node, problem, anyCase, byLine } = read(pattern)
  if (problem !== undefined) return problem
  const size = sizeOf(node)
  if (size > mostSteps) return 'The pattern repeats too much'
  const made: Pattern = {
    size,
    find: (...asked) => {
      let find = finders.get(made)
      if (find === undefined) {
        if (stepsKept > 100 * mostSteps) {
          finders.clear()
          stepsKept = 0
        }
        find = finder(stepsOf(node), anyCase, byLine)
        finders.set(made, find)
        stepsKept += size + 50
      }
      return find(...asked)
    },
  }
  return made
}
