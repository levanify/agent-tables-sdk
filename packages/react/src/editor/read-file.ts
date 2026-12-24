import { isRefusal, type Refusal, readCsv, readExcel, refuse, type Sheet } from '@agent-tables/engine'
import { say } from '../words/say.ts'

export const tableFiles = '.csv,.tsv,.txt,.xlsx,text/csv,text/tab-separated-values'
const most = 50 * 1024 * 1024
export interface TableFile {
  readonly sheets: readonly Sheet[]
  /** A spreadsheet knows what is a number. A text file does not. */
  readonly isTyped: boolean
}
export const fileTitle = (file: File): string =>
  file.name
    .replace(/\.\w+$/, '')
    .trim()
    .slice(0, 190) || 'Imported'
/** Reads a text file or a spreadsheet. What a file is, its first bytes say better than its name. */
export async function readTableFile(file: File): Promise<TableFile | Refusal> {
  if (file.size > most) return refuse('too_large', say('This file is too large to read here'))
  const bytes = new Uint8Array(await file.arrayBuffer()),
    starts = (...sign: number[]) => sign.every((byte, at) => bytes[at] === byte)
  if (starts(0x50, 0x4b) || starts(0xd0, 0xcf)) {
    const sheets = await readExcel(bytes)
    return isRefusal(sheets) ? sheets : { sheets: sheets.filter(({ rows }) => rows.length > 0), isTyped: true }
  }
  // Excel saves "Unicode text" in this way.
  const text = new TextDecoder(starts(0xff, 0xfe) ? 'utf-16le' : 'utf-8').decode(bytes)
  return { sheets: [{ name: fileTitle(file), rows: readCsv(text) }], isTyped: false }
}
