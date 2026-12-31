import { Effect } from 'effect'
import { type Cell, cell, lookOf, textOf } from './cells.ts'
import type { RawEdit } from './change.ts'
import { type Input, mostColumns, tableFromRows } from './csv.ts'
import { exactDuration } from './durations.ts'
import { mostRecords } from './edits/records.ts'
import { type Base, type Field, fieldsOf, inOrder, type Row, recordsOf, showsEach, type Table } from './model.ts'
import { isRefusal, type Refusal, refuse } from './refusal.ts'
import { walkXml, xmlText } from './xml.ts'
import { unzip, zipped } from './zip.ts'

export interface Sheet {
  readonly name: string
  readonly rows: readonly (readonly Input[])[]
}

/** Everything of a workbook that is unpacked, together. */
const mostBytes = 100 * 1024 * 1024
/** All text in the cells. Many cells can share one long text, so a small file could still fill the memory. */
const mostText = 20_000_000
const mostSheets = 50
const day = 86_400_000

const lastDigits = (address: string): number => address.search(/\d/)
/** AB12 is column 27. */
function columnOf(address: string): number {
  const end = lastDigits(address)
  let column = 0
  for (const letter of end < 0 ? address : address.slice(0, end)) column = column * 26 + letter.charCodeAt(0) - 64
  return column - 1
}
const nameOfColumn = (at: number): string =>
  `${at < 26 ? '' : nameOfColumn(Math.floor(at / 26) - 1)}${String.fromCharCode(65 + (at % 26))}`

type Looks = 'date' | 'time' | 'number'
const builtIn = (id: number): Looks =>
  (id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)
    ? 'date'
    : (id >= 18 && id <= 21) || id === 45 || id === 47
      ? 'time'
      : 'number'
function looksOf(format: string): Looks {
  // Excel allows no longer ones, and the patterns below would take far too long.
  if (format.length > 255) return 'number'
  // Text in quotes, colours and lengths of time such as [h]:mm say nothing about dates.
  const code = format.replaceAll(/"[^"]*"|\\.|_.|\*./g, '').toLowerCase()
  if (/\[(?:h+|m+|s+)\]/.test(code)) return 'number'
  const bare = code.replaceAll(/\[[^\]]*\]/g, '')
  return /[yd]/.test(bare) ? 'date' : /h|s/.test(bare) ? 'time' : /m/.test(bare) ? 'date' : 'number'
}
function dateOf(serial: number, looks: Looks, isFrom1904: boolean): Input {
  if (looks === 'number' || serial < 0 || serial > 2_958_466) return serial
  // Excel believes that 1900 had a 29 February, so the days before March are one off.
  const days = isFrom1904 ? serial + 1_462 : serial < 60 ? serial + 1 : serial
  const text = new Date(Math.round(((days - 25_569) * day) / 60_000) * 60_000).toISOString()
  if (looks === 'time' && serial < 1) return text.slice(11, 16)
  return Math.abs(serial - Math.round(serial)) < 1 / 86_400 ? text.slice(0, 10) : text.slice(0, 16)
}
/** A letter that XML cannot hold is written as _x0007_. */
const unescaped = (text: string): string =>
  text.includes('_x')
    ? text.replaceAll(/_x([0-9a-f]{4})_/gi, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)))
    : text

/** Reads the sheets of an .xlsx file. Of a formula it takes the last result, and never the formula. */
export const excelIn = Effect.fnUntraced(function* (
  bytes: Uint8Array<ArrayBuffer>,
): Effect.fn.Return<readonly Sheet[] | Refusal> {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf)
    return refuse(
      'invalid',
      'This is an old .xls file, or one with a password. Save it as .xlsx without a password first',
    )
  const files = yield* unzip(bytes, (name) => /^\/?xl\/.*\.(?:xml|rels)$/i.test(name), mostBytes)
  return isRefusal(files) ? files : sheetsOrWhy(files)
})
function sheetsOrWhy(files: ReadonlyMap<string, Uint8Array>): readonly Sheet[] | Refusal {
  try {
    return sheetsIn(files)
  } catch (error) {
    if (error instanceof RangeError) return refuse('invalid', 'This Excel file is damaged')
    throw error
  }
}
function sheetsIn(files: ReadonlyMap<string, Uint8Array>): readonly Sheet[] | Refusal {
  const byName = new Map([...files].map(([name, bytes]) => [name.replace(/^\//, '').toLowerCase(), bytes]))
  const read = (name: string): string | undefined => {
    const bytes = byName.get(name.toLowerCase())
    if (bytes === undefined) return undefined
    const isWide = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0x3c && bytes[1] === 0)
    return new TextDecoder(isWide ? 'utf-16le' : 'utf-8').decode(bytes)
  }
  const book = read('xl/workbook.xml')
  if (book === undefined) return refuse('invalid', 'This is not an Excel file')
  const places = new Map<string, string>()
  walkXml(read('xl/_rels/workbook.xml.rels') ?? '', {
    open: (name, at) => {
      const target = at('Target') ?? ''
      if (name === 'Relationship' && /\/worksheet$/.test(at('Type') ?? ''))
        places.set(at('Id') ?? '', target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`)
    },
  })
  const found: { name: string; place: string }[] = []
  let isFrom1904 = false
  walkXml(book, {
    open: (name, at) => {
      if (name === 'workbookPr') isFrom1904 = ['1', 'true'].includes(at('date1904') ?? '')
      if (name !== 'sheet') return
      const place = places.get(at('id') ?? '')
      if (place !== undefined) found.push({ name: at('name') ?? 'Sheet', place })
    },
  })
  if (found.length > mostSheets) return refuse('too_large', `A file can have at most ${mostSheets} sheets`)
  const texts = sharedTexts(read('xl/sharedStrings.xml') ?? ''),
    looks = looksIn(read('xl/styles.xml') ?? '')
  const left = { text: mostText }
  const sheets: Sheet[] = []
  for (const { name, place } of found) {
    const rows = rowsIn(name, read(place) ?? '', { texts, looks, isFrom1904, left })
    if (isRefusal(rows)) return rows
    sheets.push({ name, rows })
  }
  return sheets
}
function sharedTexts(xml: string): readonly string[] {
  const texts: string[] = []
  let text = '',
    isIn = false,
    isSaid = false
  walkXml(xml, {
    open: (name) => {
      if (name === 'si') text = ''
      if (name === 'rPh') isSaid = true
      if (name === 't') isIn = !isSaid
    },
    text: (part) => {
      if (isIn) text += part
    },
    close: (name) => {
      if (name === 't') isIn = false
      if (name === 'rPh') isSaid = false
      if (name === 'si') texts.push(unescaped(text))
    },
  })
  return texts
}
/** What the numbers of each style look like. */
function looksIn(xml: string): readonly Looks[] {
  const own = new Map<number, Looks>(),
    looks: Looks[] = []
  let isIn = false
  walkXml(xml, {
    open: (name, at) => {
      if (name === 'numFmt') own.set(Number(at('numFmtId')), looksOf(at('formatCode') ?? ''))
      if (name === 'cellXfs') isIn = true
      if (name !== 'xf' || !isIn) return
      const id = Number(at('numFmtId') ?? 0)
      looks.push(own.get(id) ?? builtIn(id))
    },
    close: (name) => {
      if (name === 'cellXfs') isIn = false
    },
  })
  return looks
}
function rowsIn(
  sheet: string,
  xml: string,
  book: {
    readonly texts: readonly string[]
    readonly looks: readonly Looks[]
    readonly isFrom1904: boolean
    readonly left: { text: number }
  },
): Sheet['rows'] | Refusal {
  const rows: Input[][] = []
  let row: Input[] = [],
    column = -1,
    kind = '',
    style = 0,
    text = '',
    isIn = false,
    isSaid = false,
    problem: Refusal | undefined
  const contentOf = (): Input => {
    if (text === '' || kind === 'e') return ''
    if (kind === 's') return book.texts[Number(text)] ?? ''
    if (kind === 'b') return text === '1' || text === 'true'
    if (kind === 'str' || kind === 'inlineStr') return unescaped(text)
    if (kind === 'd') return /T(?!00:00)/.test(text) ? text.slice(0, 16) : text.slice(0, 10)
    const number = Number(text)
    // Excel keeps 15 digits, and shows 0.1 + 0.2 as 0.3.
    return Number.isFinite(number)
      ? dateOf(Number(number.toPrecision(15)), book.looks[style] ?? 'number', book.isFrom1904)
      : text
  }
  walkXml(xml, {
    open: (name, at) => {
      if (problem !== undefined) return
      if (name === 'row') {
        row = []
        column = -1
      } else if (name === 'c') {
        const address = at('r')
        column = address === undefined ? column + 1 : columnOf(address)
        kind = at('t') ?? 'n'
        style = Number(at('s') ?? 0)
        text = ''
      } else if (name === 'rPh') isSaid = true
      else if (name === 'v' || name === 't') isIn = !isSaid
    },
    text: (part) => {
      if (isIn) text += part
    },
    close: (name) => {
      if (problem !== undefined) return
      if (name === 'v' || name === 't') isIn = false
      else if (name === 'rPh') isSaid = false
      else if (name === 'c') {
        const value = contentOf()
        // Cells without a value can stand anywhere, only to have a colour.
        if (value === '') return
        if (!(column >= 0 && column < mostColumns)) {
          problem = refuse('too_large', `${sheet} has more than ${mostColumns} columns`)
          return
        }
        if (typeof value === 'string') book.left.text -= value.length
        if (book.left.text < 0) problem = refuse('too_large', 'There is too much text in this file')
        while (row.length < column) row.push('')
        row[column] = value
      } else if (name === 'row' && row.length > 0) {
        if (rows.length > mostRecords) problem = refuse('too_large', `${sheet} has more than ${mostRecords} rows`)
        rows.push(row)
      }
    },
  })
  return problem ?? rows
}

const longestName = 31
/** Names that Excel takes, each one once. */
function sheetNames(names: readonly string[]): readonly string[] {
  const taken = new Set<string>()
  return names.map((wanted) => {
    const clean = wanted
      .replaceAll(/[[\]:*?/\\\p{Cc}]/gu, ' ')
      .replaceAll(/^'+|'+$/g, '')
      .trim()
    for (let count = 1; ; count++) {
      const end = count === 1 ? '' : ` ${count}`,
        name = `${(clean || 'Sheet').slice(0, longestName - end.length)}${end}`
      if (taken.has(name.toLowerCase())) continue
      taken.add(name.toLowerCase())
      return name
    }
  })
}
const longestText = 32_767
function escaped(text: string): string {
  const cut = text.length > longestText ? `${text.slice(0, longestText - 1)}…` : text
  return xmlText(
    cut
      .toWellFormed()
      .replaceAll(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_')
      // biome-ignore lint/suspicious/noControlCharactersInRegex: these are the ones that XML cannot hold.
      .replaceAll(/[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g, (letter) => {
        const code = letter.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')
        return `_x${code}_`
      }),
  )
}
/** The styles a workbook uses, each one kept once. The first is what a plain cell has. */
class Styles {
  readonly #formats: string[] = []
  /** Text that starts like a formula. This mark keeps it text also after somebody edits the cell. */
  readonly asText = 1
  readonly heading = 2
  of(format: string): number {
    let at = this.#formats.indexOf(format)
    if (at < 0) at = this.#formats.push(format) - 1
    return at + 3
  }
  xml(): string {
    const own = this.#formats.map((code, at) => `<numFmt numFmtId="${164 + at}" formatCode="${xmlText(code)}"/>`),
      uses = this.#formats.map(
        (_, at) => `<xf numFmtId="${164 + at}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`,
      )
    return `${head}<styleSheet xmlns="${main}">${own.length === 0 ? '' : `<numFmts count="${own.length}">${own.join('')}</numFmts>`}<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${uses.length + 3}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" quotePrefix="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" quotePrefix="1" applyFont="1"/>${uses.join('')}</cellXfs></styleSheet>`
  }
}
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n',
  main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
  office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  packed = 'http://schemas.openxmlformats.org/package/2006',
  type = 'application/vnd.openxmlformats-officedocument.spreadsheetml'

function numberFormat(field: Field): string | undefined {
  if (field.kind !== 'number') return undefined
  const digits = field.decimals === 0 ? '0' : `0.${'0'.repeat(field.decimals)}`
  if (field.format === 'percent') return `${digits}%`
  return field.format === 'money' ? `"${field.symbol.replaceAll('"', '')}"#,##${digits}` : `#,##${digits}`
}
function cellXml(address: string, base: Base, table: Table, kept: Field, value: Cell, styles: Styles): string {
  // The total of prices is a price, and the latest of some dates a date.
  const field = showsEach(kept) ? kept : lookOf(base, kept, table).field
  if (field.kind === 'checkbox') return `<c r="${address}" t="b"><v>${value === true ? 1 : 0}</v></c>`
  if (value === undefined || value === '') return ''
  if (typeof value === 'number' && field.kind === 'duration') return textXml(address, exactDuration(value), 0)
  if (typeof value === 'number' && !(field.kind === 'counter' && field.prefix !== undefined)) {
    const format = numberFormat(field)
    return `<c r="${address}"${format === undefined ? '' : ` s="${styles.of(format)}"`}><v>${value}</v></c>`
  }
  if (typeof value === 'boolean') return `<c r="${address}" t="b"><v>${value ? 1 : 0}</v></c>`
  if ((field.kind === 'date' || field.kind === 'madeAt' || field.kind === 'changedAt') && typeof value === 'string') {
    const isTimed = field.kind !== 'date' || field.time,
      serial = Date.parse(isTimed ? `${value.slice(0, 16)}Z` : `${value.slice(0, 10)}T00:00Z`) / day + 25_569
    // Excel has no dates before 1900, and its first two months are one day off.
    if (serial >= 61)
      return `<c r="${address}" s="${styles.of(isTimed ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd')}"><v>${serial}</v></c>`
  }
  const text = textOf(base, kept, value, table)
  return textXml(address, text, /^[=+\-@\t\r]/.test(text) ? styles.asText : 0)
}
const textXml = (address: string, text: string, style: number): string =>
  `<c r="${address}" t="inlineStr"${style === 0 ? '' : ` s="${style}"`}><is><t xml:space="preserve">${escaped(text)}</t></is></c>`

export interface Written {
  readonly table: Table
  readonly rows: readonly Row[]
  readonly fields: readonly Field[]
  readonly name?: string
}
/** An .xlsx file with one sheet for each of these. Text is always written as text, never as a formula. */
export function excelOf(base: Base, written: readonly Written[]): Effect.Effect<Uint8Array<ArrayBuffer>> {
  const styles = new Styles(),
    names = sheetNames(written.length === 0 ? ['Empty'] : written.map(({ table, name }) => name ?? table.name))
  const sheets = names.map((_, sheet) => {
    const { table, rows, fields } = written[sheet] ?? { rows: [], fields: [] },
      lines = [`<row r="1">${fields.map(({ name }, at) => textXml(`${nameOfColumn(at)}1`, name, 2)).join('')}</row>`]
    for (const [index, row] of rows.entries()) {
      if (table === undefined) break
      const cells = fields.map((field, at) =>
        cellXml(`${nameOfColumn(at)}${index + 2}`, base, table, field, cell(base, table, row, field), styles),
      )
      lines.push(`<row r="${index + 2}">${cells.join('')}</row>`)
    }
    return `${head}<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${fields.length === 0 ? '' : `<cols><col min="1" max="${fields.length}" width="18" customWidth="1"/></cols>`}<sheetData>${lines.join('')}</sheetData></worksheet>`
  })
  const each = (make: (number: number, name: string) => string) => names.map((name, at) => make(at + 1, name)).join('')
  return zipped([
    {
      name: '[Content_Types].xml',
      text: `${head}<Types xmlns="${packed}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/>${each((at) => `<Override PartName="/xl/worksheets/sheet${at}.xml" ContentType="${type}.worksheet+xml"/>`)}</Types>`,
    },
    {
      name: '_rels/.rels',
      text: `${head}<Relationships xmlns="${packed}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      text: `${head}<workbook xmlns="${main}" xmlns:r="${office}"><sheets>${each((at, name) => `<sheet name="${xmlText(name)}" sheetId="${at}" r:id="rId${at}"/>`)}</sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      text: `${head}<Relationships xmlns="${packed}/relationships">${each((at) => `<Relationship Id="rId${at}" Type="${office}/worksheet" Target="worksheets/sheet${at}.xml"/>`)}<Relationship Id="rId${names.length + 1}" Type="${office}/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: 'xl/styles.xml', text: styles.xml() },
    ...sheets.map((text, at) => ({ name: `xl/worksheets/sheet${at + 1}.xml`, text })),
  ])
}
/** Every table of a base, whole. */
export const excelOfBase = (base: Base): Effect.Effect<Uint8Array<ArrayBuffer>> =>
  excelOf(
    base,
    inOrder(base.tables).map((table) => ({ table, rows: recordsOf(table), fields: fieldsOf(table) })),
  )

/** The edits that make a new table of each sheet that has something in it. Text files are one sheet, and not typed. */
export function tablesFromSheets(
  base: Base,
  sheets: readonly Sheet[],
  id: () => string,
  isTyped = true,
): { readonly edits: readonly RawEdit[]; readonly tables: readonly string[] } | Refusal {
  const taken = new Set(Object.values(base.tables).map(({ name }) => name.toLowerCase())),
    edits: RawEdit[] = [],
    tables: string[] = []
  for (const sheet of sheets) {
    if (sheet.rows.length === 0) continue
    const wanted = sheet.name.trim().slice(0, 190) || 'Imported'
    let name = wanted
    for (let count = 2; taken.has(name.toLowerCase()); count++) name = `${wanted} ${count}`
    taken.add(name.toLowerCase())
    const table = id(),
      made = tableFromRows(name, table, sheet.rows, isTyped)
    if (isRefusal(made)) return made
    edits.push(...made)
    tables.push(table)
  }
  return tables.length === 0 ? refuse('invalid', 'There is nothing in this file') : { edits, tables }
}

/** `excelIn` for code with promises. */
export const readExcel = (bytes: Uint8Array<ArrayBuffer>): Promise<readonly Sheet[] | Refusal> =>
  Effect.runPromise(excelIn(bytes))
/** `excelOf` for code with promises. */
export const writeExcel = (base: Base, written: readonly Written[]): Promise<Uint8Array<ArrayBuffer>> =>
  Effect.runPromise(Effect.suspend(() => excelOf(base, written)))
/** `excelOfBase` for code with promises. */
export const writeBaseExcel = (base: Base): Promise<Uint8Array<ArrayBuffer>> => Effect.runPromise(excelOfBase(base))
