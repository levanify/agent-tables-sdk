/**
 * Every address that a page or a visitor asks, once and well, with the whole answer. One shop goes through them one
 * after another, so what one of them changes shows in the answers to those after it.
 */
import { beforeAll, expect, test } from 'vitest'
import { ask, type Question, type Shop, shop } from './shop.ts'
import { forAll } from './support.ts'

const at = '/api/bases/{base}',
  form = '/api/forms/{base}/m_ask',
  view = '/api/views/{token}',
  shelf = '/api/bases/{shelf}'
const nobody = { as: 'nobody', headers: { Origin: 'http://localhost:4500' } } as const,
  named = { 'X-File-Name': 'a%20leaf.txt' }
const session = 'a page in a test'
const asked: readonly (readonly [method: string, path: string, question?: Question])[] = [
  ['GET', '/healthz', nobody],
  ['GET', '/app/{base}/p_2', nobody],
  ['GET', '/api/me'],
  ['GET', '/api/me', nobody],
  ['GET', '/api/connecting'],
  ['GET', '/api/inbox'],
  ['GET', '/api/inbox?after=1'],
  ['GET', '/api/inbox/settings'],
  ['GET', '/api/bases'],
  ['GET', at],
  ['GET', at, { as: 'cy' }],
  ['GET', `${at}/people`],
  ['GET', `${at}/sharing`],
  ['GET', `${at}/sharing`, { as: 'cy' }],
  ['GET', `${at}/history?before=2`],
  ['GET', `${at}/tables/t_teas/records/r_sencha/history?before=4`],
  ['GET', `${at}/trash`],
  ['GET', `${at}/runs`],
  ['GET', `${at}/ai`],
  ['GET', `${at}/form-passwords`],
  ['GET', `${at}/secrets`],
  ['GET', `${at}/change-hooks`],
  ['GET', `${at}/tables/Teas/csv`],
  ['GET', `${at}/tables/Teas/csv?view={view}`],
  ['GET', `${at}/files/{note}`],
  ['GET', `${at}/files/{note}?download&name=${encodeURIComponent('Blätter "neu".txt')}`],
  ['GET', `${at}/links`],
  ['GET', `${shelf}/syncs`],
  ['GET', `${shelf}/syncs/from`],
  ['GET', `${shelf}/syncs/from?base={base}`],
  ['GET', view, nobody],
  ['GET', `${view}/csv`, nobody],
  ['GET', `${view}/files/{note}`, nobody],
  ['POST', `${view}/open`, { ...nobody, sends: { password: 'none is needed' } }],
  ['GET', form, nobody],
  ['POST', `${form}/pass`, { ...nobody, sends: { password: 'none is needed' } }],
  [
    'POST',
    `${at}/scripts`,
    {
      sends: {
        scripts: [
          { code: 'output = input.a + 1', input: { a: 1 } },
          { code: 'nope(', input: null },
        ],
      },
    },
  ],
  // And those that change something.
  ['POST', form, { ...nobody, sends: { answers: { f_name: 'Rooibos' } } }],
  ['POST', `${form}/files/f_photo`, { as: 'nobody', headers: { ...nobody.headers, ...named }, sends: 'A leaf' }],
  ['POST', '/v1/hooks/{base}/w_hook/{secret}', { as: 'nobody', sends: { name: 'Matcha' } }],
  ['POST', '/v1/hooks/{base}/w_hook', { as: 'nobody', headers: { Authorization: 'Bearer {secret}' }, sends: '' }],
  ['POST', '/api/bases', { sends: { title: '  Cups  ' } }],
  [
    'POST',
    '/api/bases/import',
    {
      sends: {
        ...{ kind: 'agent-tables-base', version: 1, title: 'Came in' },
        base: { tables: {}, comments: {}, forms: {}, dashboards: {}, workflows: {} },
      },
    },
  ],
  ['PATCH', at, { sends: { title: 'Tea house' } }],
  ['POST', `${at}/duplicate`, { sends: { title: 'Copy' } }],
  [
    'POST',
    `${at}/changes`,
    {
      sends: {
        ...{ changeId: 'change-12345678', session, says: 'Sell one', baseRevision: '{revision}' },
        edits: [{ edit: 'setValues', table: 'Teas', records: [{ id: 'r_sencha', values: { Left: 3 } }] }],
      },
    },
  ],
  ['POST', `${at}/undo`, { sends: { changeId: 'undo-12345678', session, undoes: '{change}' } }],
  ['POST', `${at}/undo`, { as: 'ben', sends: { changeId: 'undo-12345678', session, undoes: '{bens}' } }],
  ['POST', `${at}/trash`, { sends: { changeId: 'back-12345678', session, items: ['{deleted}'] } }],
  ['POST', `${at}/press`, { sends: { workflow: 'w_sold', records: ['r_sencha'] } }],
  ['POST', `${at}/watch`, { sends: { table: 't_teas', record: 'r_sencha', on: true } }],
  ['POST', `${at}/ai`, { sends: { table: 'Teas', field: 'f_sum', records: ['r_sencha'] } }],
  ['POST', `${at}/ai/cancel`, { sends: { table: 'Teas', field: 'f_sum' } }],
  ['POST', `${at}/webhooks`, { sends: { workflow: 'w_hook' } }],
  ['POST', `${at}/form-passwords`, { sends: { form: 'm_ask', password: 'open sesame' } }],
  ['GET', form, nobody],
  ['POST', `${form}/pass`, { ...nobody, sends: { password: 'wrong' } }],
  ['POST', `${at}/secrets`, { sends: { host: '{host}', name: 'Authorization', value: 'Bearer hidden' } }],
  ['POST', `${at}/connections`, { sends: { name: 'Stock', app: 'slack', address: 'http://{host}/services/T0/B0/y' } }],
  ['POST', `${at}/connections/remove`, { sends: { name: 'Sales' } }],
  ['POST', `${at}/change-hooks/remove`, { sends: { hook: '{hook}' } }],
  ['POST', `${at}/files`, { headers: named, sends: 'A leaf' }],
  ['POST', `${at}/links`, { sends: { table: 'Teas', view: '{view}', password: 'open sesame' } }],
  ['PATCH', `${at}/links/{link}`, { sends: { csv: false } }],
  ['GET', `${view}/csv`, nobody],
  ['DELETE', `${at}/links/{link}`],
  ['GET', view, nobody],
  ['POST', `${shelf}/syncs`, { sends: { name: 'More', view: { base: '{base}', table: 't_teas', view: '{view}' } } }],
  ['PATCH', `${shelf}/syncs/{filled}`, { sends: { keeps: true } }],
  ['POST', `${shelf}/syncs/{filled}/update`],
  ['POST', '/api/inbox/read', { sends: {} }],
  ['POST', '/api/inbox/settings', { sends: { off: ['comment'], email: false } }],
  ['POST', `${at}/restore`, { sends: { changeId: 'restore-12345678', revision: 1 } }],
  ['POST', `${at}/sharing`, { sends: { principal: 'member:{home}:{zoe}', role: 'viewer' } }],
  ['DELETE', `${at}/sharing`, { sends: { principal: 'member:{home}:{zoe}' } }],
  ['DELETE', at],
  ['GET', '/api/bases'],
  ['POST', `${at}/bring-back`],
  ['POST', '/access/signout'],
]

let tea: Shop
beforeAll(async () => {
  const [opened, end] = await forAll(shop)
  tea = opened
  return end
})
test.each(asked.map(([method, path, question], at) => ({ at: at + 1, method, path, question })))(
  '$at $method $path',
  async ({ method, path, question }) => {
    expect({ question, ...(await ask(tea, method, path, question)) }).toMatchSnapshot()
  },
)
