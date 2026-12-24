import type { RawEdit } from '@agent-tables/engine'
import { afterEach, expect, test } from 'vitest'
import { createTables } from './index.ts'

const origin = 'http://localhost:4500'
const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})
/** Ann's base with an open form, and the ways to edit it and to send the form without an account. */
async function asking(form: object) {
  const { app, close } = createTables({ database: ':memory:', origin })
  closing.push(close)
  let cookie = '',
    turn = 0
  const send = async (method: string, path: string, body?: unknown, as = '') => {
    const response = await app.request(path, {
      method,
      headers: { Cookie: as, Origin: origin, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    cookie = response.headers.get('Set-Cookie')?.split(';')[0] ?? cookie
    return { status: response.status, body: JSON.parse(await response.text()) }
  }
  await send('POST', '/api/sign-up', { name: 'Ann', email: 'ann@example.com', password: 'long enough 1' })
  const { id } = (await send('POST', '/api/bases', { title: 'Sales' }, cookie)).body
  const edit = async (...edits: readonly RawEdit[]) => {
    const { revision } = (await send('GET', `/api/bases/${id}`, undefined, cookie)).body
    const sent = { changeId: `change-${++turn}`, baseRevision: revision, session: 'the page', says: 'Test', edits }
    return send('POST', `/api/bases/${id}/changes`, sent, cookie)
  }
  const made = await edit(
    {
      edit: 'addTable',
      id: 't_people',
      name: 'People',
      fields: [
        { id: 'f_name', name: 'Name', kind: 'text' },
        { id: 'f_stage', name: 'Stage', kind: 'choice', options: ['Lead', 'Secret'] },
        { id: 'f_from', name: 'Source', kind: 'text' },
        { id: 'f_deal', name: 'Deal', kind: 'number' },
      ],
    },
    { edit: 'addForm', id: 'm_ask', table: 'People', name: 'Ask us', open: true, ...form },
  )
  expect(made.status).toBe(200)
  const address = `/api/forms/${id}/m_ask`
  return {
    edit,
    look: () => send('GET', address),
    answer: (answers: object) => send('POST', address, { answers }),
    records: async () =>
      Object.values((await send('GET', `/api/bases/${id}`, undefined, cookie)).body.base.tables.t_people.records),
  }
}

test('a form stops at its number of answers, even when their records are deleted', async () => {
  const { edit, look, answer, records } = await asking({ questions: [{ field: 'Name' }], limit: 2 })
  expect((await answer({ f_name: 'One' })).status).toBe(200)
  expect((await answer({ f_name: 'Two' })).status).toBe(200)
  const [first] = (await records()) as readonly { id: string }[]
  await edit({ edit: 'deleteRecords', table: 'People', records: [first?.id] })
  expect(await answer({ f_name: 'Three' })).toMatchObject({
    status: 404,
    body: { message: 'This form has all the answers it takes' },
  })
  expect((await look()).status).toBe(404)
  await edit({ edit: 'changeForm', form: 'Ask us', limit: 3 })
  expect((await answer({ f_name: 'Three' })).status).toBe(200)
  expect(await records()).toHaveLength(2)
})
test('a form stops at its closing date', async () => {
  const { edit, look, answer, records } = await asking({
    questions: [{ field: 'Name' }],
    closes: '2020-01-31T18:00:00Z',
  })
  expect(await look()).toMatchObject({ status: 404, body: { message: 'This form closed on 2020-01-31' } })
  expect((await answer({ f_name: 'Late' })).status).toBe(404)
  expect(await records()).toHaveLength(0)
  await edit({ edit: 'changeForm', form: 'Ask us', closes: new Date(Date.now() + 60_000).toISOString() })
  expect((await answer({ f_name: 'In time' })).status).toBe(200)
})
test('a form shows and takes only its questions and the options they offer', async () => {
  const { look, answer, records } = await asking({
    questions: [
      { field: 'Name', required: true },
      { field: 'Stage', options: ['Lead'] },
      { field: 'Source', hidden: true, required: true },
    ],
  })
  expect(JSON.stringify((await look()).body)).not.toMatch(/Secret|Deal/)
  expect((await answer({ f_name: 'A', f_stage: 'Secret' })).status).toBe(400)
  expect((await answer({ f_name: 'A', f_stage: 'Lead', f_from: 'ad', f_deal: 9 })).status).toBe(200)
  // Nobody can put a hidden answer right, so one that does not fit is left out.
  expect((await answer({ f_name: 'B', f_from: { not: 'text' } })).status).toBe(200)
  expect(await records()).toMatchObject([{ values: { f_name: 'A', f_from: 'ad' } }, { values: { f_name: 'B' } }])
  expect(JSON.stringify(await records())).not.toContain('f_deal')
})
