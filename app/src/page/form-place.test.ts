import {
  type Base,
  emptyBase,
  type Form,
  type HeldFile,
  idsFrom,
  isRefusal,
  openForm,
  packFile,
  type RawEdit,
  refuse,
  request,
} from '@agent-tables/engine'
import { type BaseHost, type BaseView, FormPage, MemoryBase } from '@agent-tables/react'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test, vi } from 'vitest'
import { FormScreen } from '../../../packages/react/src/editor/screens/form.tsx'
import { forgetUnfinished, keepUnfinished, readUnfinished } from '../../../packages/react/src/editor/unfinished.ts'
import { FormPlace, formAt, lookAt } from './form-place.tsx'

afterEach(() => vi.unstubAllGlobals())
const show = (element: ReactNode) => renderToStaticMarkup(element)
const context = { id: idsFrom('form'), by: 'u_ann', byName: 'Ann', isOwner: true, now: '2026-01-05T10:00:00.000Z' }
function made(base: Base, ...edits: readonly RawEdit[]): Base {
  const done = request(base, edits, context, 'owner')
  if (isRefusal(done)) throw new Error(done.message)
  return done.base
}
const base = made(
  emptyBase,
  { edit: 'addTable', id: 't_jobs', name: 'Jobs', fields: [{ name: 'Name', kind: 'text' }] },
  {
    edit: 'addTable',
    id: 't_people',
    name: 'People',
    fields: [
      { id: 'f_name', name: 'Name', kind: 'text' },
      { id: 'f_cv', name: 'CV', kind: 'files' },
      { id: 'f_job', name: 'Job', kind: 'link', table: 'Jobs' },
    ],
  },
  {
    edit: 'addForm',
    id: 'm_ask',
    table: 'People',
    name: 'Apply',
    open: true,
    keeps: true,
    questions: [
      { field: 'Name' },
      { field: 'CV', takes: 'pdf', most: 2 },
      { heading: 'Job', when: { field: 'Name', test: 'filled' } },
      { field: 'Job', names: true, required: true },
    ],
  },
)
const open = openForm(base, 'm_ask')
if (isRefusal(open)) throw new Error(open.message)
const cv = packFile({ id: 'x_1', name: 'cv.pdf', type: 'application/pdf', size: 9 } as HeldFile)

test('under /form/ only ever a form is shown, whatever else the address says', () => {
  const at = (pathname: string, search = '', hash = '') => formAt({ pathname, search, hash })
  expect(at('/form/a_1/m_1', '?prefill_Name=Ada')).toEqual({ address: '/api/forms/a_1/m_1', given: 'prefill_Name=Ada' })
  for (const hash of ['#a_1/t_1', '#form/a_2/m_2', ''])
    expect(at('/form/a_1/m_1', '', hash)?.address).toBe('/api/forms/a_1/m_1')
  expect(at('/form/', '', '#a_1')).toBeDefined()
  expect(at('/', '?a=1', '#form/a_1/m_1?prefill_Name=Ada')).toEqual({
    address: '/api/forms/a_1/m_1',
    given: 'a=1&prefill_Name=Ada',
  })
  expect(at('/', '', '#a_1/t_1')).toBeUndefined()
})
test('a form with a password asks for it first, and names nothing', async () => {
  const at = { address: '/api/forms/a_1/m_1', given: '' }
  vi.stubGlobal('fetch', async () => Response.json({ message: 'This form needs a password' }, { status: 401 }))
  const shut = await lookAt(at)
  expect(shut.opened).toBeUndefined()
  const page = show(createElement(FormPlace, shut))
  expect(page).toContain('type="password"')
  expect(page).not.toMatch(/Apply|Send/)
  vi.stubGlobal('fetch', async () => Response.json({ message: 'This form is closed' }, { status: 404 }))
  await expect(lookAt(at)).rejects.toThrow('This form is closed')
})
test('files and records can be chosen on a form', () => {
  const page = show(
    createElement(FormPage, {
      open,
      address: 'prefill_Name=Ada',
      send: async () => undefined,
      addFile: async () => refuse('invalid', 'No'),
      findRecords: async () => ({ records: [], more: false }),
    }),
  )
  expect(page).toContain('accept="application/pdf,.pdf"')
  expect(page).toContain('PDF files, at most 2')
  expect(page).toContain('aria-label="Find in Job, needed"')
  expect(page).not.toMatch(/Jobs|unfinished/)
  const empty = show(createElement(FormPage, { open, send: async () => undefined }))
  expect(empty).toContain('Files cannot be added here')
  expect(empty).not.toContain('Job')
})
test('unfinished answers stay in the browser only when asked for, without files', () => {
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, text: string) => kept.set(key, text),
    removeItem: (key: string) => kept.delete(key),
  })
  const findRecords = async () => ({ records: [], more: false })
  const page = () => show(createElement(FormPage, { open, send: async () => undefined, keepAs: 'here', findRecords }))
  expect(page()).toContain('Save my unfinished answers in this browser')
  expect(kept.size).toBe(0)
  keepUnfinished('here', open, { answers: { f_name: 'Ada', f_cv: [cv], f_job: ['r_1'] }, names: { r_1: 'Cook' } })
  expect(readUnfinished('here', open)).toEqual({
    answers: { f_name: 'Ada', f_job: ['r_1'] },
    names: { r_1: 'Cook' },
  })
  expect(page()).toMatch(/value="Ada"[\s\S]*Take out Cook/)
  kept.set('here', '{"answers":')
  expect(readUnfinished('here', open)).toBeUndefined()
  forgetUnfinished('here')
  expect(kept.size).toBe(0)
  vi.stubGlobal('localStorage', undefined)
  expect(page()).toContain('Apply')
})

const view: BaseView = {
  id: 'a_1',
  title: 'Base',
  base,
  revision: 1,
  role: 'owner',
  limited: false,
  me: { id: 'u_ann', name: 'Ann' },
  people: [],
  waiting: 0,
  connected: true,
  closed: undefined,
  canUndo: false,
  canRedo: false,
  notices: [],
}
test('whoever sets up a form sees what strangers can send and see, and how to share it', () => {
  const form = base.forms.m_ask as Form
  const host: BaseHost = Object.assign(new MemoryBase(), {
    formAddress: () => 'https://tables.test/#form/a_1/m_ask',
    embedAddress: () => 'https://tables.test/form/a_1/m_ask',
    formPasswords: async () => [],
    setFormPassword: async () => undefined,
  })
  const page = show(createElement(FormScreen, { host, act: () => true, now: view, form }))
  for (const text of [
    'People can send',
    'Most files in one answer',
    'Anyone with the link can send files',
    'Anyone with the link to this form can search the names of the records in Jobs',
    'Show this section only when',
    'Offer to save unfinished answers in the browser',
    'Ask for a password',
    'Show it on another site…',
  ])
    expect(page).toContain(text)
  const alone = show(createElement(FormScreen, { host: new MemoryBase(), act: () => true, now: view, form }))
  expect(alone).not.toMatch(/Ask for a password|Show it on another site/)
})
