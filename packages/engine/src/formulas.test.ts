import { afterEach, describe, expect, test, vi } from 'vitest'
import { attempt, crm, fieldNamed, made, tableNamed, worked } from './base.testing.ts'
import { cell, describeBase, formulaFunctions, isRefusal, recordsOf, textOf } from './index.ts'

const withField = (formula: string, base = crm, name = 'X') =>
  made(base, { edit: 'addField', table: 'People', field: { name, kind: 'formula', formula } })
function shown(base: typeof crm, record = 'r_bob', name = 'X') {
  const table = tableNamed(base, 'People'),
    row = table.records[record],
    field = fieldNamed(base, 'People', name)
  if (row === undefined) throw new Error(`No record ${record}`)
  return textOf(base, field, cell(base, table, row, field), table)
}
const answer = (formula: string, record?: string) => shown(withField(formula), record)
function refused(formula: string): string {
  const done = attempt(crm, { edit: 'addField', table: 'People', field: { name: 'X', kind: 'formula', formula } })
  if (!isRefusal(done)) throw new Error('It was not refused')
  return done.message
}
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('the list of functions', () => {
  test.each(formulaFunctions.filter(({ gives }) => gives !== undefined))('$example gives $gives', (one) => {
    expect(answer(one.example)).toBe(one.gives)
  })
  test('says everything an agent needs to write one', () => {
    expect(formulaFunctions.find(({ name }) => name === 'MID')).toEqual({
      name: 'MID',
      kind: 'Text',
      written: 'MID(text, start, count)',
      says: expect.any(String),
      example: 'MID("quick brown fox", 7, 5)',
      gives: 'brown',
    })
    for (const { name, example } of formulaFunctions) expect(example).toContain(name)
  })
})

test.each([
  // As the reference of Airtable has them.
  ['SUBSTITUTE("gold mold", "old", "et", 1)', 'get mold'],
  ['SWITCH(1, 1, "one", 2, "two", "many")', 'one'],
  ['SWITCH(7, 1, "one", 2, "two", "many")', 'many'],
  ['SWITCH(7, 1, "one")', ''],
  ['ROUND(3.5, 0)', '4'],
  ['CEILING(1.01)', '2'],
  ['FLOOR(1.99)', '1'],
  ['EVEN(-1.6)', '-2'],
  ['ODD(-1.1)', '-3'],
  ['LOG(1000)', '3'],
  ['COUNTALL(1, 2, 3, "", "four")', '5'],
  ['DATEADD("07/10/19", 10, "days")', '2019-07-20'],
  ['DATEADD("07/10/19 01:01:00", 60, "seconds")', '2019-07-10T01:02'],
  ['DATETIME_DIFF("04/06/2019 12:00", "04/05/2019 11:00", "days")', '1'],
  ['REGEX_MATCH("Hello World", "Hello.World")', 'true'],
  ['REGEX_EXTRACT("Hello World", "W.*")', 'World'],
  ['REGEX_REPLACE("Hello World", " W.*", "")', 'Hello'],
  ['MID("02-25-2018_In-Progress", 12, 30)', 'In-Progress'],
  // The edges of each.
  ["CONCATENATE('single', \" 'and' \", 'it\\'s')", "single 'and' it's"],
  ['FIND("o", "foo", 3) & "," & FIND("O", "foo") & "," & SEARCH("x", "foo")', '3,0,'],
  ['REPT("ab", -1) & REPT("ab", 2)', 'abab'],
  ['VALUE("no")', ''],
  ['VALUE("-12.5%")', '-0.125'],
  ['T(12) & T("x")', 'x'],
  ['ENCODE_URL_COMPONENT("é(1)")', '%C3%A9%281%29'],
  ['XOR(TRUE, TRUE)', 'false'],
  ['MOD(-7, 5)', '3'],
  ['MOD(1, 0)', ''],
  ['SQRT(-1)', ''],
  ['ROUNDDOWN(4.35, 2) & " " & ROUNDUP(4.35, 2) & " " & ROUNDUP(-1234, -2)', '4.35 4.35 -1300'],
  ['AVERAGE("a", BLANK())', ''],
  ['DATEADD("2026-01-31", 1, "month")', '2026-02-28'],
  ['DATEADD("2024-02-29", 1, "years")', '2025-02-28'],
  ['DATEADD("2026-01-05", 90, "minutes")', '2026-01-05T01:30'],
  ['DATEADD("2026-01-05T10:00", -1, "Q")', '2025-10-05T10:00'],
  ['DATEADD(BLANK(), 1, "days")', ''],
  ['DATETIME_DIFF("2026-02-28", "2026-01-31", "months")', '1'],
  ['DATETIME_DIFF("2026-01-15", "2026-03-01", "months")', '-1'],
  ['DATETIME_DIFF("2026-01-01", "2025-12-31T23:59")', '60'],
  ['DATETIME_FORMAT("2026-12-31", "[Week] W [of] GGGG, Do MMMM, DDDD, Q")', 'Week 53 of 2026, 31st December, 365, 4'],
  [
    'DATETIME_FORMAT("2016-06-08T18:30:45", "LLLL | LTS | L | hh A | SSS")',
    'Wednesday, June 8, 2016 6:30 PM | 6:30:45 PM | 06/08/2016 | 06 PM | 000',
  ],
  [
    'DATETIME_FORMAT(SET_TIMEZONE("2026-01-05T10:00", "America/New_York"), "YYYY-MM-DD HH:mm Z")',
    '2026-01-05 05:00 -05:00',
  ],
  ['DATETIME_PARSE("5 January 26, 9pm", "D MMMM YY, ha")', '2026-01-05T21:00'],
  ['DATETIME_PARSE("31/12/2025", "DD/MM/YYYY")', '2025-12-31'],
  ['DATETIME_PARSE("31/02/2025", "DD/MM/YYYY")', ''],
  ['DATETIME_PARSE("2/17/2013 7:31 pm")', '2013-02-17T19:31'],
  ['WEEKDAY("2026-01-04", "Monday") & WEEKDAY("2026-01-04")', '60'],
  ['WEEKNUM("2026-01-04") & WEEKNUM("2026-01-04", "Monday")', '21'],
  [
    'WORKDAY("2026-01-05", -1) & " " & WORKDAY("2026-01-03", 1) & " " & WORKDAY("2026-01-09", 5, "2026-01-12")',
    '2026-01-02 2026-01-05 2026-01-19',
  ],
  ['WORKDAY_DIFF("2026-01-09", "2026-01-05") & WORKDAY_DIFF("2026-01-03", "2026-01-04")', '-50'],
  ['IS_SAME("2026-01-05T10:00", "2026-01-05") & IS_SAME("2026-01-05T10:00", "2026-01-05", "day")', 'falsetrue'],
  ['REGEX_REPLACE("2026-01-05", "(\\d+)-(\\d+)-(\\d+)", "$3/$2/$1 ($&) $$")', '05/01/2026 (2026-01-05) $'],
  ['REGEX_REPLACE("a1b22", "[^\\\\d]", "")', '122'],
  ['REGEX_REPLACE("abc", "x*", "-")', '-a-b-c-'],
  ['REGEX_MATCH("Émile", "(?i)^É\\p{L}+$") & REGEX_MATCH("ab", "^a$|c")', 'truefalse'],
  ['REGEX_EXTRACT("<b>x</b>", "<.+?>") & REGEX_EXTRACT("none", "\\d{2,}")', '<b>'],
])('%s is %s', (formula, wanted) => {
  expect(answer(formula)).toBe(wanted)
})

describe('formulas about a record', () => {
  test('know its ID, when it was made and its fields', () => {
    expect(answer('RECORD_ID() & " " & CREATED_TIME()')).toBe('r_bob 2026-01-05T10:00')
    expect(answer('DATETIME_FORMAT({Next call}, "D MMM")', 'r_ada')).toBe('1 Feb')
    expect(answer('DATETIME_FORMAT({Next call}, "D MMM")')).toBe('')
  })
  test('take choices, links and rollups one by one', () => {
    expect(answer('ARRAYJOIN({Tags}, "; ") & " " & COUNTA({Tags})')).toBe('VIP; Press 2')
    expect(answer('COUNTA({Tags}) & COUNTALL({Tags}, {Stage})', 'r_cy')).toBe('02')
    expect(answer('ARRAYSLICE({Tags}, -1)')).toBe('Press')
    expect(answer('ARRAYJOIN(ARRAYCOMPACT({Tags}), "+") & ARRAYJOIN(ARRAYFLATTEN({Tags}), "-")')).toBe(
      'VIP+PressVIP-Press',
    )
    const base = made(
      crm,
      { edit: 'addField', table: 'People', field: { name: 'Twice', kind: 'formula', formula: 'ROUND({Deal} / 1000)' } },
      { edit: 'addField', table: 'Companies', field: { name: 'All', kind: 'rollup', link: 'People', field: 'Twice' } },
      {
        edit: 'addField',
        table: 'Companies',
        field: {
          name: 'Say',
          kind: 'formula',
          formula:
            'ARRAYJOIN({All}, "+") & "=" & SUM(ARRAYUNIQUE({All})) & " of " & COUNT({All}) & ", " & AVERAGE({All})',
        },
      },
    )
    const table = tableNamed(base, 'Companies'),
      [acme] = recordsOf(table)
    expect(acme && cell(base, table, acme, fieldNamed(base, 'Companies', 'Say'))).toBe('0+1=1 of 2, 0.5')
  })
  test('keep names in text as they are when a field is renamed', () => {
    const base = made(withField("'{Deal}' & {Deal}"), {
      edit: 'changeField',
      table: 'People',
      field: 'Deal',
      name: 'Worth',
    })
    expect(JSON.stringify(describeBase(base))).toContain("'{Deal}' & {Worth}")
    expect(shown(base)).toBe('{Deal}1200.2')
  })
})

describe('errors', () => {
  test('stay blank, unless the formula makes or looks for them', () => {
    expect(answer('1 / 0')).toBe('')
    expect(answer('ISERROR(1 / 0) & ISERROR({Deal} * 2) & ISERROR({Next call}) & ISERROR("a" * 2)')).toBe(
      'truefalsefalsetrue',
    )
    expect(answer('IF({Deal} > 1000, ERROR(), "fine") & "!"')).toBe('#ERROR!')
    expect(answer('IF({Deal} > 1000, ERROR(), "fine") & "!"', 'r_ada')).toBe('fine!')
  })
  test('of one formula go on into the next', () => {
    const base = withField('{X} & "more"', withField('ERROR()'), 'Y')
    expect(shown(base, 'r_bob', 'Y')).toBe('#ERROR!')
    expect(shown(withField('IF(ISERROR({X}), "caught")', base, 'Z'), 'r_bob', 'Z')).toBe('caught')
  })
  test('in the writing are refused with a reason', () => {
    expect(refused('DATEADD({Next call}, 1, "dayz")')).toContain('"dayz" is not a unit of time')
    expect(refused('SET_TIMEZONE({Next call}, "Mars")')).toContain('no time zone "Mars"')
    expect(refused('REGEX_MATCH({Name}, "(a")')).toContain('not closed')
    expect(refused('REGEX_MATCH({Name}, "(?=a)")')).toContain('cannot look ahead')
    expect(refused('REGEX_MATCH({Name}, "(a)\\1")')).toContain('cannot look back')
    expect(refused('MID({Name}, 1)')).toContain('MID takes 3 values')
    expect(refused('LAST_MODIFIED_TIME()')).toContain('no function LAST_MODIFIED_TIME')
  })
})

describe('the clock', () => {
  test('moves on in a base that nobody changes', () => {
    vi.useFakeTimers({ now: new Date('2026-01-05T23:58:40Z') })
    const base = withField('NOW() & " " & TODAY() & " " & FROMNOW("2026-01-01")')
    expect(shown(base)).toBe('2026-01-05T23:58 2026-01-05 5 days')
    vi.setSystemTime(new Date('2026-01-05T23:58:59Z'))
    expect(shown(base)).toBe('2026-01-05T23:58 2026-01-05 5 days')
    vi.setSystemTime(new Date('2026-01-06T00:01:00Z'))
    expect(shown(base)).toBe('2026-01-06T00:01 2026-01-06 5 days')
    expect(shown(withField('TONOW("2026-01-10")'))).toBe('4 days')
  })
  test.each(['UTC', 'Asia/Singapore', 'America/New_York'])('of the computer does not matter: %s', (zone) => {
    vi.stubEnv('TZ', zone)
    expect(answer('HOUR("2026-01-05T01:30") & DAY("2026-01-05T01:30") & DAYS("1/6/2026", "Jan 5 2026")')).toBe('151')
  })
})

describe('a formula cannot hold up the server', () => {
  const long = made(crm, {
    edit: 'setValues',
    table: 'People',
    records: [{ id: 'r_bob', values: { Name: `${'a'.repeat(99_999)}!` } }],
  })
  test.each([
    '(a+)+$',
    '((a*)*)*b',
    '(?:a|a|aa)+$',
    '.*.*.*.*=.*',
    '(?:a{0,30}){0,30}b',
    `${'('.repeat(100)}a${')*'.repeat(100)}b`,
  ])('with the pattern %s', (pattern) => {
    const base = withField(`REGEX_REPLACE({Name}, "${pattern}", "$&$&")`, long)
    const start = worked()
    shown(base)
    // It takes some milliseconds. With the patterns of JavaScript the first one would not end.
    expect(worked() - start).toBeLessThan(1_500)
  })
  test('with a pattern that repeats too much', () => {
    const start = worked()
    expect(refused('REGEX_MATCH({Name}, "((a{999}){999}){999}")')).toContain('repeats too much')
    expect(refused('REGEX_MATCH({Name}, "(?:(?:(?:){999}){999}){999}")')).toContain('repeats too much')
    expect(refused(`REGEX_MATCH({Name}, "${'a'.repeat(501)}")`)).toContain('at most 500 letters')
    expect(worked() - start).toBeLessThan(1_500)
  })
  test('with text that grows without end', () => {
    expect(answer('ISERROR(REPT("ab", 1000000000000))')).toBe('true')
    expect(answer('ISERROR(SUBSTITUTE(REPT("a", 100000), "a", "aaaa"))')).toBe('true')
    expect(answer('LEN(REPT("a", 100000))')).toBe('100000')
    let base = withField('{Name} & {Name}', long, 'F0')
    for (let count = 1; count < 40; count++) base = withField(`{F${count - 1}} & {F${count - 1}}`, base, `F${count}`)
    expect(shown(base, 'r_bob', 'F2').length).toBe(800_000)
    expect(shown(base, 'r_bob', 'F39')).toBe('')
  })
})

describe('a table with many records and patterns', () => {
  const count = 50_000
  function table(text: (at: number) => string, formulas: readonly string[]) {
    const records = Object.fromEntries(
      Array.from({ length: count }, (_, at) => {
        const id = `r_${at}`
        return [id, { id, order: at, number: at, at: '', by: '', values: { f_name: text(at) } }]
      }),
    )
    const start = { id: 't_big', name: 'Big', order: 1, views: {}, records }
    const fields = { f_name: { id: 'f_name', name: 'Name', order: 1, kind: 'text' as const } }
    return made(
      { ...crm, tables: { t_big: { ...start, fields } } },
      ...formulas.map((formula, at) => ({
        edit: 'addField',
        table: 'Big',
        field: { name: `X${at}`, kind: 'formula', formula },
      })),
    )
  }
  /** Works out every formula, and stops when that takes too long. It counts the work of this process, not the time. */
  function all(base: typeof crm, isBackwards = false) {
    const big = tableNamed(base, 'Big'),
      fields = Object.values(big.fields).filter(({ kind }) => kind === 'formula'),
      start = process.cpuUsage().user,
      values: unknown[] = []
    for (const row of isBackwards ? recordsOf(big).toReversed() : recordsOf(big)) {
      for (const field of fields) values.push(cell(base, big, row, field))
      if (process.cpuUsage().user - start > 20_000_000) break
    }
    return values
  }
  test.each([
    'REGEX_MATCH({Name} & REPT("a", 5000) & "!", "(a+)+$")',
    'REGEX_MATCH(REPT("a", 500), "(a?){200}a{200}")',
    'REGEX_REPLACE({Name} & REPT("a", 5000), ".", "b")',
    'REGEX_REPLACE({Name} & REPT("a", 5000), "a(z?)", REPT("$1", 5000))',
    'REGEX_MATCH("abc", {Name} & REPT("(?:a{9}\\p{L}){9}", 20))',
  ])('ends, and says that it went wrong: %s', { timeout: 60_000 }, (formula) => {
    // It takes about 3 seconds. Without a limit for the whole base it would take from minutes to days.
    const values = all(table(String, [`ISERROR(${formula})`]))
    expect(values).toHaveLength(count)
    expect(values.every((value) => value === true)).toBe(true)
  })
  test('gives every result of an ordinary one', { timeout: 60_000 }, () => {
    const base = table(
      (at) => `Order for the customer in the north, ABC-${at} ok`,
      ['REGEX_EXTRACT({Name}, "[A-Z]+-\\d+")', 'REGEX_REPLACE({Name}, ".*?([A-Z]+)-(\\d+).*", "$2 $1")'],
    )
    expect(all(base)).toEqual(Array.from({ length: count }, (_, at) => [`ABC-${at}`, `${at} ABC`]).flat())
  })
  test('gives the same whichever cell is asked first', { timeout: 60_000 }, () => {
    const text = (at: number) => `${'a'.repeat((at * 7) % 400)}!`
    const formulas = ['REGEX_MATCH({Name}, "(a+)+$")', 'REGEX_MATCH({Name}, "(a|b|" & LEN({Name}) & ")*c")']
    const values = all(table(text, formulas))
    expect(new Set(values)).toEqual(new Set([false, undefined]))
    const again = all(table(text, formulas), true),
      pairs = Array.from({ length: count }, (_, at) => again.slice(at * 2, at * 2 + 2))
    expect(pairs.toReversed().flat()).toEqual(values)
  })
})
