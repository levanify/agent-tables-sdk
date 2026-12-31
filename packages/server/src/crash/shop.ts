/** The tea shop that the tests of whole answers ask, with one of everything. */
import { createHash } from 'node:crypto'
import { type Answer, type Ask, closing, company, origin, receiver } from './support.ts'

const base64 = (text: string) => Buffer.from(text).toString('base64')
/** A tea shop with one of everything, for tests that look at whole answers. Nothing happens in it by itself. */
export async function shop() {
  const { host } = await receiver(),
    here = await company({ sendTo: [host], ai: () => new Promise(() => undefined), aiPerDay: 0, mail: async () => {} }),
    [ann, key] = [here.page('ann'), here.key('ann')],
    v1 = here.program(key)
  const ok = async (ask: Ask, method: string, path: string, body?: object): Promise<Answer> => {
    const reply = await ask(method, path, body)
    if (reply.status !== 200) throw new Error(`${method} ${path}: ${JSON.stringify(reply.body)}`)
    return reply.body
  }
  const { base } = await ok(v1, 'POST', '/v1/bases', { title: 'Tea shop' }),
    at = `/v1/bases/${base}`
  const edit = async (edits: readonly object[], ask = v1): Promise<Answer> => {
    const { revision } = await ok(v1, 'GET', at)
    return ok(ask, 'POST', `${at}/edits`, { revision, says: 'Set up', edits })
  }
  const flow = { edit: 'addWorkflow', table: 'Teas' }
  await edit([
    {
      ...{ edit: 'addTable', id: 't_teas', name: 'Teas' },
      fields: [
        { id: 'f_name', name: 'Name', kind: 'text' },
        { id: 'f_left', name: 'Left', kind: 'number' },
        { id: 'f_kind', name: 'Kind', kind: 'choice', options: ['Green', 'Black'] },
        { id: 'f_photo', name: 'Photo', kind: 'files' },
        { id: 'f_sum', name: 'Summary', kind: 'text', ai: { prompt: 'Sum up {Name}', when: 'hand' } },
      ],
    },
    {
      ...{ edit: 'addRecords', table: 'Teas' },
      records: [
        { id: 'r_sencha', values: { Name: 'Sencha', Left: 3, Kind: 'Green' } },
        { id: 'r_assam', values: { Name: 'Assam', Left: 5, Kind: 'Black' } },
        { id: 'r_again', values: { Name: 'Assam', Left: 1, Kind: 'Black' } },
        { id: 'r_old', values: { Name: 'Dust', Left: 0 } },
      ],
    },
    {
      ...{ edit: 'addForm', id: 'm_ask', table: 'Teas', name: 'Ask', open: true },
      questions: [{ field: 'Name', required: true }, { field: 'Photo' }],
    },
    { ...flow, id: 'w_sold', name: 'Sold out', when: 'pressed', steps: [{ kind: 'set', values: { Left: 0 } }] },
    {
      ...{ ...flow, id: 'w_hook', name: 'Delivery', when: 'webhook' },
      steps: [{ kind: 'add', table: 'Teas', values: { Name: '{hook.name}' } }],
    },
  ])
  await here.share(base, 'ben', 'editor')
  await here.share(base, 'cy', 'viewer')
  const count = [{ edit: 'setValues', table: 'Teas', records: [{ id: 'r_sencha', values: { Left: 4 } }] }],
    change: string = (await edit(count)).change,
    bens: string = (
      await edit(
        [{ edit: 'addField', table: 'Teas', field: { name: 'Origin', kind: 'text' } }],
        here.program(here.key('ben')),
      )
    ).change
  await edit([{ edit: 'deleteRecords', table: 'Teas', records: ['r_old'] }])
  const comment = (await edit([{ edit: 'addComment', table: 'Teas', record: 'r_sencha', text: 'Order more' }])).made[0]
  const { file } = await ok(v1, 'POST', `${at}/files`, {
    ...{ table: 'Teas', record: 'r_sencha', field: 'Photo', name: 'note.txt', content: base64('Leaves') },
  })
  const view: string = (await ok(v1, 'GET', at)).tables[0].views[0].id
  await ok(v1, 'POST', `${at}/workflows/run`, { workflow: 'Sold out', records: ['r_again'] })
  const link = await ok(v1, 'POST', `${at}/links`, { table: 'Teas', view, csv: true })
  const { hook } = await ok(v1, 'POST', `${at}/change-webhooks`, { address: `http://${host}/x`, kinds: ['deleted'] })
  const slack = { name: 'Sales', app: 'slack', address: `http://${host}/services/T0/B0/x` }
  await ok(v1, 'POST', `${at}/workflows/connections`, slack)
  const { address } = await ok(ann, 'POST', `/api/bases/${base}/webhooks`, { workflow: 'w_hook' })
  const shelf: string = (await ok(v1, 'POST', '/v1/bases', { title: 'Shelf' })).base,
    { table: filled } = await ok(v1, 'POST', `/v1/bases/${shelf}/syncs`, {
      name: 'Teas',
      view: { base, table: 'Teas', view },
    })
  const mention = [{ edit: 'addComment', table: 'Teas', record: 'r_assam', text: `Look, <@${here.enter('ann').id}>` }]
  await edit(mention, here.program(here.key('ben')))
  const cups: string = (await ok(v1, 'POST', '/v1/bases', { title: 'Cupboard' })).base
  await ok(v1, 'POST', `/v1/bases/${cups}/import`, { name: 'Cups', csv: 'Cup,Size\nBlue,2\n' })
  const { excel } = await ok(v1, 'GET', `/v1/bases/${cups}/excel?table=Cups`),
    { items } = await ok(v1, 'GET', `${at}/trash`),
    { revision } = await ok(v1, 'GET', at)
  return {
    ...{ here, ann, key, host },
    /** What a test can name in an address or a body, as in {base}. */
    known: {
      ...{ base, shelf, cups, filled, view, comment, change, bens, hook, excel, revision: String(revision) },
      ...{ link: String(link.id), token: String(link.address.split('/').at(-1)), note: String(file.id) },
      ...{ deleted: String(items[0].item), secret: String(address.split('/').at(-1)), host },
      /** What the content of note.txt is known by. */
      leaves: createHash('sha256').update('Leaves').digest('hex'),
      ...{ home: here.team.home, zoe: here.enter('zoe').id },
    } as Readonly<Record<string, string>>,
  }
}
export type Shop = Awaited<ReturnType<typeof shop>>
/** Puts what the shop knows in the places that name it. "{revision}" alone becomes a number. */
export const filledIn = ({ known }: Shop, text: string): string =>
  text
    .replaceAll('"{revision}"', known.revision ?? '')
    .replaceAll(/\{(\w+)\}/g, (all, name: string) => known[name] ?? all)
/** An answer without what is different each time: IDs that the shop knows get their names, and new ones a number. */
export function still({ known }: Shop, text: string): string {
  const made = new Map<string, string>()
  let said = text
  for (const [name, value] of Object.entries(known).toSorted(([, a], [, b]) => b.length - a.length))
    if (name !== 'revision') said = said.replaceAll(value, `{${name}}`)
  return said
    .replaceAll(/\b([a-z]_)(?=[a-z]*\d)(?:[0-9a-f]{24}|[0-9a-z]{13,17})\b/g, (id, prefix: string) => {
      const name = made.get(id) ?? `${prefix}new${made.size + 1}`
      made.set(id, name)
      return name
    })
    .replaceAll(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/g, '{time}')
    .replaceAll(/\b[0-9a-f]{64}\b/g, '{print}')
    .replaceAll(/whsec_[\w+/=]+/g, 'whsec_{secret}')
    .replaceAll(/(?<![\w-])[\w-]{43}(?![\w-])/g, '{new token}')
}

/** One request, with places such as {base} filled in from the shop. */
export interface Question {
  /** Ann, who owns the shop, if left out. "agent" acts for her, "reader" only reads, and "nobody" says nothing. */
  readonly as?: 'ben' | 'cy' | 'zoe' | 'agent' | 'reader' | 'nobody'
  readonly headers?: Readonly<Record<string, string>>
  /** What is sent as JSON, or this very text. */
  readonly sends?: object | string
}
const shownHeaders = [
  ...['allow', 'cache-control', 'content-disposition', 'content-security-policy', 'content-type', 'etag', 'location'],
  ...['retry-after', 'set-cookie', 'vary', 'www-authenticate'],
]
/** The answer to a request as a whole: status, the headers that matter, and what is in it. */
export async function ask(shop: Shop, method: string, path: string, { as, headers = {}, sends }: Question = {}) {
  const { here, key } = shop
  const who: Record<string, string> =
    as === 'nobody'
      ? {}
      : as === 'agent' || as === 'reader'
        ? { Authorization: `Bearer ${as === 'agent' ? key : here.key('ann', false)}` }
        : { Cookie: here.cookie(as ?? 'ann'), Origin: origin }
  const type = typeof sends === 'object' ? { 'Content-Type': 'application/json' } : {}
  const given = Object.entries({ ...who, ...type, ...headers }).map(([name, value]) => [name, filledIn(shop, value)])
  const response = await here.fetch(filledIn(shop, path), {
    ...{ method, redirect: 'manual' },
    headers: given as [string, string][],
    ...(sends === undefined ? {} : { body: typeof sends === 'string' ? sends : filledIn(shop, JSON.stringify(sends)) }),
  })
  const text = await response.text(),
    said = still(shop, text)
  return {
    status: response.status,
    headers: Object.fromEntries(
      shownHeaders.flatMap((name) => {
        const value = response.headers.get(name)
        return value === null ? [] : [[name, still(shop, value)]]
      }),
    ),
    said: text !== '' && response.headers.get('Content-Type')?.includes('json') === true ? JSON.parse(said) : said,
  }
}
/** The same for a whole file of tests: it stays until the last of them is over. */
export async function openShop(): Promise<{ readonly shop: Shop; readonly close: () => Promise<void> }> {
  const opened = await shop(),
    stays = closing.splice(0)
  return {
    shop: opened,
    close: async () => {
      for (const one of stays.reverse()) await one()
    },
  }
}
