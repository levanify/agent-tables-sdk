import { globSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, test } from 'vitest'
import { collect, textsIn } from '../../scripts/collect.ts'
import { refusals } from '../../scripts/heard.ts'
import { sayPeriod } from '../editor/screens/names.ts'
import { languageFor, languages, speakIn } from './languages.ts'
import { colorNames, roleNames } from './names.ts'
import { language, say, sayCount, sayHeard, sayList, speak, type Words } from './say.ts'

afterEach(() => speak('en-US'))

test('a text is in the language of the page, and in English where nobody has translated it', () => {
  speak('de', { 'Delete {name}?': '{name} löschen?' })
  expect(say('Delete {name}?', { name: 'Deals' })).toBe('Deals löschen?')
  expect(say('Rename {name}', { name: 'Deals' })).toBe('Rename Deals')
  expect(language()).toBe('de')
})
test('roles and colors have a name in the language of the page', () => {
  speak('de', { viewer: 'Betrachter', green: 'Grün' })
  expect(roleNames()).toEqual({ viewer: 'Betrachter', commenter: 'commenter', editor: 'editor', owner: 'owner' })
  expect(colorNames()).toMatchObject({ green: 'Grün', red: 'red' })
})
test('a name with braces or dollars in it stays as somebody wrote it', () => {
  expect(say('Delete {name}?', { name: '{name} $& $1' })).toBe('Delete {name} $& $1?')
})
test('numbers in a text are written the way of the language', () => {
  expect(sayCount(2500, '{count} record', '{count} records')).toBe('2,500 records')
  speak('de')
  expect(say('Show more ({count})', { count: 2500 })).toBe('Show more (2.500)')
})
describe('a text with a count', () => {
  const records = (count: number) => sayCount(count, '{count} record', '{count} records')
  test('has two forms in English', () => {
    expect([0, 1, 2].map(records)).toEqual(['0 records', '1 record', '2 records'])
  })
  test('has one form in Japanese, also for one', () => {
    speak('ja', { '{count} records': { other: '{count}件' } })
    expect([1, 2].map(records)).toEqual(['1件', '2件'])
  })
  test('has as many forms as the language needs', () => {
    speak('pl', {
      '{count} records': {
        one: '{count} rekord',
        few: '{count} rekordy',
        many: '{count} rekordów',
        other: '{count} rekordu',
      },
    })
    expect([1, 3, 5].map(records)).toEqual(['1 rekord', '3 rekordy', '5 rekordów'])
  })
  test('is in English where nobody has translated it', () => {
    speak('de')
    expect([1, 2].map(records)).toEqual(['1 record', '2 records'])
  })
})
test('names after each other follow the language', () => {
  expect(sayList(['Ada', 'Bo', 'Cy'])).toBe('Ada, Bo, and Cy')
  speak('de')
  expect(sayList(['Ada', 'Bo', 'Cy'])).toBe('Ada, Bo und Cy')
})
test('periods of a chart are named the way of the language', () => {
  const names = ['Jan 2026', 'Q1 2026', 'Week of 2026-01-05', '2026-01-05', '2026']
  expect(names.map(sayPeriod)).toEqual(names)
  speak('de', { 'Week of {day}': 'Woche ab {day}' })
  expect(['Dec 2026', 'Week of 2026-01-05'].map(sayPeriod)).toEqual(['Dez. 2026', 'Woche ab 2026-01-05'])
})
test('a refusal of the server is looked up by its English text', () => {
  speak('de', { 'Sign in first': 'Melde dich zuerst an' })
  expect(sayHeard('Sign in first')).toBe('Melde dich zuerst an')
  expect(sayHeard('Deals has no field Stage')).toBe('Deals has no field Stage')
})

test('the language is the first one that the browser asks for and the editor speaks', () => {
  expect(languageFor(['it-IT', 'fr-CA', 'de'])).toBe('fr')
  expect(languageFor(['pt-PT'])).toBe('pt-BR')
  expect(languageFor(['zh-CN'])).toBe('zh-Hans')
  // Who reads traditional Chinese gets the next language, not simplified Chinese.
  expect(languageFor(['zh-TW', 'ja'])).toBe('ja')
  expect(languageFor(['en-US@posix', 'it'])).toBe('en')
})
test('dates and numbers follow the kind of the language that the reader uses', async () => {
  await speakIn('de', ['en-GB', 'de-CH'])
  expect(language()).toBe('de-CH')
  await speakIn('de', ['en-GB'])
  expect(language()).toBe('de')
})

describe('the script', () => {
  const problems = (code: string) => textsIn(code, 'a.tsx', new Map())
  test('says what cannot be translated', () => {
    expect(problems('const f = () => say(name)')).toEqual(['a.tsx:1 say needs its text as a plain string'])
    expect(problems("const names = { grid: say('Grid') }")).toEqual([
      'a.tsx:1 say runs before the language is known. Call it inside a function',
    ])
    expect(problems('const f = () => <p>Hello</p>')).toEqual(['a.tsx:1 “Hello” is not said through say'])
    expect(problems("const f = () => <Press says={say('Add')} />")).toEqual([])
  })
})

/** While this is true, a list may lack words, which are shown in English. Turn it off once all lists are complete. */
const mayLackWords = false
const { words, problems } = collect()
const listOf = (id: string): Words =>
  JSON.parse(readFileSync(new URL(`./${id}.json`, import.meta.url), 'utf8')) as Words
const placesIn = (text: Words[string] = ''): readonly string[] =>
  (typeof text === 'string' ? [text] : Object.values(text)).flatMap((one) => one.match(/\{\w+\}/g) ?? [])

test('every text of the interface can be translated', () => {
  expect(problems).toEqual([])
})
test('en.json has the texts of the interface. If not, run "pnpm words"', () => {
  expect(listOf('en')).toEqual(words)
})
test('the refusals that are looked up are still said somewhere', () => {
  const packages = new URL('../../../', import.meta.url),
    said = globSync('{engine,server}/src/**/*.ts', { cwd: packages })
      .filter((file) => !file.endsWith('.test.ts'))
      .map((file) => readFileSync(new URL(file, packages), 'utf8'))
      .join('\n')
  expect(refusals.filter((text) => !said.includes(text))).toEqual([])
})
describe.each(languages.filter(({ id }) => id !== 'en'))('the words in $name', ({ id }) => {
  const list = listOf(id)
  test('are all still used', () => {
    expect(Object.keys(list).filter((key) => !(key in words))).toEqual([])
  })
  test.skipIf(mayLackWords)('are complete', () => {
    expect(Object.keys(words).filter((key) => !(key in list))).toEqual([])
  })
  test('keep every place, and add none', () => {
    const wrong = Object.entries(list).filter(([key, mine]) => {
      const english = words[key] ?? key
      return Object.entries(typeof mine === 'string' ? { other: mine } : mine).some(([form, text]) => {
        // The English text for one may say less, such as “Delete record” beside “Delete {count} records”.
        const wanted = placesIn(typeof english === 'string' || form !== 'one' ? key : english.one),
          has = placesIn(text)
        return wanted.some((place) => !has.includes(place)) || has.some((place) => !placesIn(english).includes(place))
      })
    })
    expect(wrong.map(([key]) => key)).toEqual([])
  })
  test('have the forms that the language counts with', () => {
    const forms = new Intl.PluralRules(id).resolvedOptions().pluralCategories
    const wrong = Object.entries(list).filter(([key, mine]) => {
      if (typeof words[key] === 'string' || typeof mine === 'string') return typeof words[key] !== typeof mine
      const has = Object.keys(mine)
      return (
        !has.includes('other') ||
        (forms.includes('one') && !has.includes('one')) ||
        has.some((form) => !forms.some((one) => one === form))
      )
    })
    expect(wrong.map(([key]) => key)).toEqual([])
  })
})
