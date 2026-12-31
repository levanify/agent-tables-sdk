import { Effect } from 'effect'
import { expect, test } from 'vitest'
import { fieldNamed, made } from './base.testing.ts'
import { guessKind } from './csv.ts'
import { readExcel } from './excel.ts'
import { emptyBase } from './model.ts'
import { valueIn } from './values.ts'
import { zipped } from './zip.ts'

const writeZip = (files: Parameters<typeof zipped>[0]) => Effect.runPromise(zipped(files))

/** Strangers send such things through a form, and while one is read, the server does nothing else. */
async function expectQuick(work: () => unknown) {
  const start = performance.now()
  await work()
  expect(performance.now() - start).toBeLessThan(500)
}
const base = made(emptyBase, {
  edit: 'addTable',
  name: 'Places',
  fields: [
    { name: 'Name', kind: 'text' },
    { name: 'Size', kind: 'number' },
    { name: 'Where', kind: 'location' },
  ],
})

test('a very long number is refused at once', () =>
  expectQuick(() =>
    expect(valueIn(base, fieldNamed(base, 'Places', 'Size'), `${'1'.repeat(20_000)}x`)).toHaveProperty('refused'),
  ))
test('a very long place is refused at once', () =>
  expectQuick(() => {
    for (const gap of [' ', '\n'])
      expect(valueIn(base, fieldNamed(base, 'Places', 'Where'), `a${gap.repeat(60_000)}b`)).toHaveProperty('refused')
  }))
test('a very long cell of a file that looks like an address is text', () =>
  expectQuick(() => expect(guessKind([`a@${'.'.repeat(80_000)} `.repeat(2)])).toBe('long')))
test('a very long look of an Excel cell is read at once', async () => {
  const bytes = await writeZip(
    Object.entries({
      'xl/workbook.xml': '<workbook><sheets><sheet name="S" r:id="r1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':
        '<Relationships><Relationship Id="r1" Type="x/worksheet" Target="worksheets/s.xml"/></Relationships>',
      'xl/styles.xml': `<styleSheet><numFmts><numFmt numFmtId="200" formatCode="${'['.repeat(80_000)}"/></numFmts></styleSheet>`,
      'xl/worksheets/s.xml':
        '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c></row></sheetData></worksheet>',
    }).map(([name, text]) => ({ name, text })),
  )
  await expectQuick(async () => expect(await readExcel(bytes)).toMatchObject([{ rows: [['Name']] }]))
})
