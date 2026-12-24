const named: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
const plain = (text: string): string =>
  text.includes('&')
    ? text.replaceAll(
        /&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w{1,8}));/gi,
        (all, hex?: string, number?: string, name = '') => {
          if (hex === undefined && number === undefined) return named[name] ?? all
          const code = hex === undefined ? Number(number) : Number.parseInt(hex, 16)
          return code > 0x10ffff ? all : String.fromCodePoint(code)
        },
      )
    : text

const finders = new Map<string, RegExp>()
function finder(attribute: string): RegExp {
  let one = finders.get(attribute)
  if (one === undefined) {
    one = new RegExp(`\\s(?:[\\w.-]+:)?${attribute}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)
    finders.set(attribute, one)
  }
  return one
}
export interface Seen {
  /** `attribute` finds one by its name without the prefix. */
  readonly open?: (name: string, attribute: (name: string) => string | undefined) => void
  readonly close?: (name: string) => void
  readonly text?: (text: string) => void
}
/** Goes through XML from start to end. Entities a file defines itself are left as they are, so none can grow. */
export function walkXml(xml: string, { open, close, text }: Seen): void {
  // Quoted parts are taken whole, as they may hold a >.
  const tag = /<(\/?)([^\s/>!?]+)((?:[^>"']|"[^"]*"|'[^']*')*)>/y
  for (let at = 0; at < xml.length; ) {
    const next = xml.indexOf('<', at),
      end = next < 0 ? xml.length : next
    if (end > at) text?.(plain(xml.slice(at, end)))
    if (next < 0) return
    const special = xml.startsWith('<![CDATA[', end)
      ? ']]>'
      : xml.startsWith('<!--', end)
        ? '-->'
        : xml.startsWith('<?', end)
          ? '?>'
          : undefined
    if (special !== undefined) {
      const stop = xml.indexOf(special, end)
      if (stop < 0) return
      if (special === ']]>') text?.(xml.slice(end + 9, stop))
      at = stop + special.length
      continue
    }
    tag.lastIndex = end
    const found = tag.exec(xml)
    if (found === null) throw new RangeError('This is not XML')
    at = tag.lastIndex
    const [, slash, full = '', rest = ''] = found,
      name = full.slice(full.indexOf(':') + 1)
    if (slash === '/') close?.(name)
    else {
      open?.(name, (wanted) => {
        const value = finder(wanted).exec(rest),
          kept = value?.[1] ?? value?.[2]
        return kept === undefined ? undefined : plain(kept)
      })
      if (rest.endsWith('/')) close?.(name)
    }
  }
}
export const xmlText = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
