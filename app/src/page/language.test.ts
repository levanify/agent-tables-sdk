import { emptyBase, idsFrom, isRefusal, request } from '@agent-tables/engine'
import { BaseEditor, MemoryBase, speak, speakIn } from '@agent-tables/react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test, vi } from 'vitest'
import { speakHere } from './language.tsx'
import { SignIn } from './sign-in.tsx'

afterEach(() => {
  vi.unstubAllGlobals()
  speak('en-US')
})
const signIn = () => renderToStaticMarkup(createElement(SignIn, { isNew: false, invite: null, done: () => undefined }))
const page = { documentElement: { lang: 'en' } }
/** A browser that asks for these languages, in which this one was chosen before. */
function browser(asked: readonly string[], chosen: string | null = null): void {
  vi.stubGlobal('navigator', { languages: asked })
  vi.stubGlobal('localStorage', { getItem: () => chosen })
  vi.stubGlobal('document', page)
}

test('a page is in the language that the browser asks for', async () => {
  browser(['de-AT', 'en'])
  await speakHere()
  expect(page.documentElement.lang).toBe('de-AT')
  const shown = signIn()
  expect(shown).toContain('Melde dich bei deinen Datenbanken an.')
  expect(shown).toContain('<option value="de" lang="de" selected="">Deutsch</option>')
  expect(shown).not.toContain('Sign in')
})
test('what was chosen goes before what the browser asks for', async () => {
  browser(['de'], 'en')
  await speakHere()
  expect(page.documentElement.lang).toBe('en')
  expect(signIn()).toContain('Sign in to your bases.')
})
test('a page inside another site, which may not read what was chosen, follows the browser', async () => {
  browser(['de'])
  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw new Error('denied')
    },
  })
  await speakHere()
  expect(page.documentElement.lang).toBe('de')
})
test('the editor counts records in the language of the page', async () => {
  const records = ['Ada', 'Bo'].map((Name) => ({ values: { Name } })),
    made = request(
      emptyBase,
      [
        { edit: 'addTable', name: 'People', fields: [{ name: 'Name', kind: 'text' }] },
        { edit: 'addRecords', table: 'People', records },
      ],
      { id: idsFrom('language'), by: 'u_ann', byName: 'Ann', isOwner: true, now: '2026-01-05T10:00:00.000Z' },
      'owner',
    )
  if (isRefusal(made)) throw new Error(made.message)
  await speakIn('de')
  expect(renderToStaticMarkup(createElement(BaseEditor, { host: new MemoryBase({ base: made.base }) }))).toContain(
    '2 Datensätze',
  )
})
