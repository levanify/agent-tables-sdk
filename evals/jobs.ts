/**
 * How much must an agent read and write to do a routine job in a base? It costs time and money, and hides what matters.
 * A script does eleven jobs over MCP in the shortest way that the instructions of the server allow, so no model is needed
 * and a real agent needs at least this much. The outcome of each job is checked, and a wrong one ends the run.
 *
 * Counted once for each job: what the tools say about themselves, the answers and what the agent sends. Directly
 * connected, an agent gets all tools. The other half has only the tools with a contract for Agent Kit, which is what Kit
 * can offer. What Kit itself adds or leaves out on the way is not in it. Not measured either: whether an agent finds the
 * right way, and that a conversation reads the same text again with each step.
 *
 * It starts the released program, so `pnpm bench --against v0.8.0` works.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const { BENCH_OUT, BENCH_VERSION, BENCH_MACHINE, PATH } = process.env
if (!BENCH_OUT) throw new Error('Run it with `pnpm bench`')
const BASES = 12
const CUSTOMERS = 200
const ORDERS = 1_000
/** Whatever is due before this day and still open is late. */
const today = '2026-07-01'
const owners = ['Ann', 'Ben', 'Cy', 'Dee', 'Eli', 'Fay']
const stages = ['New', 'Packed', 'Sent', 'Paid', 'Late']
const words = 'tea cup box gift green black pot spoon tin large small order again fragile express invoice school'.split(
  ' ',
)

/** The same seed gives the same bases. */
let seed = 7
const roll = () => {
  seed = (seed * 48271) % 2147483647
  return seed / 2147483647
}
const upTo = (most: number) => Math.floor(roll() * (most + 1))
const pick = <T>(list: readonly T[]): T => {
  const one = list[upTo(list.length - 1)]
  if (one === undefined) throw new Error('Nothing to pick from')
  return one
}
const text = (count: number) => Array.from({ length: count }, () => pick(words)).join(' ')
const day = () => new Date(Date.UTC(2026, 5, 1 + upTo(60))).toISOString().slice(0, 10)

function madeUp() {
  const customers = Array.from({ length: CUSTOMERS }, (_, i) => ({
    id: `r_c${i}`,
    // The last three are there twice.
    Name: `${pick(['Harbor', 'Cedar', 'Quartz', 'Willow', 'Falcon'])} ${pick(['Foods', 'Labs', 'School'])} ${i < CUSTOMERS - 3 ? i : i - 3}`,
    Email: i < CUSTOMERS - 3 ? `buyer${i}@example.com` : undefined,
    City: pick(['Singapore', 'Hanoi', 'Lyon', 'Porto']),
  }))
  for (const at of [1, 2, 3]) {
    const [first, second] = [customers[CUSTOMERS - 3 - at], customers[CUSTOMERS - at]]
    if (first && second) second.Name = first.Name
  }
  const orders = Array.from({ length: ORDERS }, (_, i) => ({
    id: `r_o${i}`,
    Name: `Order ${i}`,
    Customer: `r_c${upTo(CUSTOMERS - 7)}`,
    Owner: pick(owners),
    Stage: pick(stages.slice(0, 4)),
    Amount: 10 + upTo(990),
    Due: day(),
    // Many orders have no note.
    Note: roll() < 0.5 ? undefined : text(4 + upTo(20)),
  }))
  return { customers, orders }
}
type Made = ReturnType<typeof madeUp>
type Order = Made['orders'][number]
const recordsOf = (list: readonly { readonly id: string }[]) => list.map(({ id, ...values }) => ({ id, values }))
const isLate = ({ Stage, Due }: Order) => Due < today && (Stage === 'New' || Stage === 'Packed')
const rules = (...list: readonly object[]) => ({ match: 'all', rules: list })

const folder = mkdtempSync(join(tmpdir(), 'tables-bench-'))
const port = await new Promise<number>((found) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const address = probe.address()
    probe.close(() => found(typeof address === 'object' && address !== null ? address.port : 0))
  })
})
const origin = `http://localhost:${port}`,
  OWNER_KEY = 'only-for-this-benchmark'
const server = spawn(process.execPath, [resolve('app/src/main.ts')], {
  cwd: folder,
  env: { PATH, NODE_ENV: 'production', PORT: `${port}`, OWNER_KEY, DATABASE: join(folder, 'tables.db') },
  stdio: ['ignore', 'pipe', 'inherit'],
})

/** What the server says is whatever it is, and the jobs look at it. */
type Answer = ReturnType<typeof JSON.parse>
try {
  await new Promise<void>((ready, failed) => {
    server.stdout.once('data', () => ready())
    server.once('exit', (code) => failed(new Error(`The server ended with ${code}`)))
  })
  const signedIn = await fetch(`${origin}/access/signin`, {
    method: 'POST',
    headers: { origin },
    body: new URLSearchParams({ key: OWNER_KEY, return: '/' }),
    redirect: 'manual',
  })
  const cookie = signedIn.headers
    .getSetCookie()
    .map((one) => one.split(';')[0])
    .join('; ')
  const connecting: Answer = await (await fetch(`${origin}/api/connecting`, { headers: { cookie } })).json()
  const rpc = async (method: string, params: object): Promise<Answer> => {
    const response = await fetch(`${origin}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${connecting.key}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
    const { result }: Answer = await response.json()
    assert(result, `${method} was not answered: ${response.status}`)
    return result
  }

  const { instructions }: { instructions: string } = await rpc('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'bench', version: '1' },
  })
  const { tools }: { tools: readonly Answer[] } = await rpc('tools/list', {})
  /** What a model gets of each tool. */
  const said = (list: readonly Answer[]) =>
    instructions.length +
    list.reduce(
      (sum, { name, description, inputSchema }) => sum + JSON.stringify({ name, description, inputSchema }).length,
      0,
    )
  const forKit = tools.filter(({ _meta }) => _meta?.kit !== undefined)
  const inKit = new Set(forKit.map(({ name }) => name))
  console.error(`${tools.length} tools: ${said(tools)} characters. ${forKit.length} with a contract: ${said(forKit)}`)

  /** Looks without counting, to set up a base and to check what a job did. */
  const look = async (name: string, args: object): Promise<Answer> => {
    const { isError, content } = await rpc('tools/call', { name, arguments: args })
    assert(!isError, `${name}: ${content[0].text}`)
    return JSON.parse(content[0].text)
  }
  let used = { read: 0, sent: 0, calls: 0 }
  /** One call of the agent. It reads the whole answer. */
  const use = async (name: string, args: object): Promise<Answer> => {
    assert(inKit.has(name), `${name} has no contract, so this job cannot be done with Kit`)
    const answer = await look(name, args)
    used.calls++
    used.sent += name.length + JSON.stringify(args).length
    used.read += JSON.stringify(answer).length
    return answer
  }

  interface Open {
    readonly base: string
    readonly revision: number
    readonly made: Made
  }
  const edit = ({ base, revision }: Open, says: string, ...edits: readonly object[]) =>
    use('edit_base', { base, revision, says, edits })
  /** An agent that has not used an edit before asks how. The description of `edit_base` already shows `addRecords`. */
  const learn = (...names: readonly string[]) => use('list_edits', { names })
  const count = async (base: string, table: string, filter?: object): Promise<number> =>
    (await look('summarize_records', { base, table, filter })).records
  /** The instructions tell an agent to write links as IDs, so it looks one up first. */
  const linkTo = async ({ base }: Open, name: string): Promise<string> => {
    if (!/links as record IDs/.test(instructions)) return name
    const { records } = await use('read_records', { base, table: 'Customers', search: name, fields: ['Name'] })
    return records.find(({ values }: Answer) => values.Name === name).id
  }
  const single = ({ customers }: Made) => pick(customers.slice(0, -6))

  // Those that write come last, because the others count what is there.
  const jobs: Readonly<Record<string, (open: Open) => Promise<void>>> = {
    'how much did a customer order': async (open) => {
      const { id, Name } = single(open.made)
      const customer = await linkTo(open, Name)
      const { value } = await use('summarize_records', {
        base: open.base,
        table: 'Orders',
        filter: rules({ field: 'Customer', test: 'is', value: customer }),
        measure: { how: 'sum', field: 'Amount' },
      })
      const right = open.made.orders
        .filter((order) => order.Customer === id)
        .reduce((sum, { Amount }) => sum + Amount, 0)
      assert.equal(value ?? 0, right)
    },
    'totals by owner and stage': async ({ base, made }) => {
      // There is one field to split by, so each stage takes a call.
      for (const stage of stages.slice(0, 4)) {
        const { groups } = await use('summarize_records', {
          base,
          table: 'Orders',
          filter: rules({ field: 'Stage', test: 'is', value: stage }),
          by: 'Owner',
          measure: { how: 'sum', field: 'Amount' },
        })
        for (const owner of owners) {
          const right = made.orders
            .filter((order) => order.Stage === stage && order.Owner === owner)
            .reduce((sum, { Amount }) => sum + Amount, 0)
          assert.equal(groups.find(({ Owner }: Answer) => Owner === owner).value ?? 0, right)
        }
      }
    },
    'find a customer': async ({ base, made }) => {
      const { id, Email } = single(made)
      const { records } = await use('read_records', { base, table: 'Customers', search: Email })
      assert.equal(records[0].id, id)
    },
    'which orders are late': async ({ base, made }) => {
      const { records } = await use('read_records', {
        base,
        table: 'Orders',
        filter: rules(
          { field: 'Due', test: 'less', value: today },
          { field: 'Stage', test: 'anyOf', value: ['New', 'Packed'] },
        ),
        fields: ['Name', 'Customer', 'Due'],
        limit: 1_000,
      })
      assert.equal(records.length, made.orders.filter(isLate).length)
    },
    'add an order': async (open) => {
      const { Name } = single(open.made)
      const values = { Name: 'New order', Customer: [await linkTo(open, Name)], Stage: 'New', Amount: 40, Due: today }
      await edit(open, 'Add an order', { edit: 'addRecords', table: 'Orders', records: [{ values }] })
      const { records } = await look('read_records', { base: open.base, table: 'Orders', search: 'New order' })
      assert.equal(records[0].values.Customer[0].name, Name)
    },
    'change the stage of an order': async (open) => {
      const { Name } = pick(open.made.orders.filter(({ Stage }) => Stage !== 'Paid'))
      const wanted = { base: open.base, table: 'Orders', filter: rules({ field: 'Name', test: 'is', value: Name }) }
      const { records } = await use('read_records', { ...wanted, fields: ['Stage'] })
      await learn('setValues')
      const change = { id: records[0].id, values: { Stage: 'Paid' } }
      await edit(open, 'Paid', { edit: 'setValues', table: 'Orders', records: [change] })
      const { records: after } = await look('read_records', wanted)
      assert.equal(after[0].values.Stage, 'Paid')
      // The next job counts what is late.
      for (const order of open.made.orders) if (order.Name === Name) order.Stage = 'Paid'
    },
    'mark all late orders': async (open) => {
      const { base, made } = open
      const { records } = await use('read_records', {
        base,
        table: 'Orders',
        filter: rules(
          { field: 'Due', test: 'less', value: today },
          { field: 'Stage', test: 'anyOf', value: ['New', 'Packed'] },
        ),
        fields: [],
        limit: 1_000,
      })
      await learn('setValues')
      const changes = records.map(({ id }: Answer) => ({ id, values: { Stage: 'Late' } }))
      await edit(open, 'Mark what is late', { edit: 'setValues', table: 'Orders', records: changes })
      const late = await count(base, 'Orders', rules({ field: 'Stage', test: 'is', value: 'Late' }))
      assert.equal(late, made.orders.filter(isLate).length)
    },
    'add a field': async (open) => {
      await learn('addField')
      const field = { name: 'Channel', kind: 'choice', options: ['Shop', 'Web', 'Phone'] }
      await edit(open, 'Where orders come from', { edit: 'addField', table: 'Orders', field })
      const { tables } = await look('read_base', { base: open.base })
      assert(tables.some(({ fields }: Answer) => fields.some(({ name }: Answer) => name === 'Channel')))
    },
    'merge customers that are there twice': async (open) => {
      const { base } = open
      const { groups } = await use('find_duplicates', { base, table: 'Customers', fields: ['Name'] })
      assert.equal(groups.length, 3)
      await use('read_records', { base, table: 'Customers', ids: groups.flat() })
      await learn('mergeRecords')
      const merges = groups.map(([keep, ...records]: readonly string[]) => ({
        ...{ edit: 'mergeRecords', table: 'Customers', keep, records },
      }))
      await edit(open, 'Merge customers', ...merges)
      assert.equal(await count(base, 'Customers'), CUSTOMERS - 3)
    },
    'make a form': async (open) => {
      await learn('addForm')
      const questions = ['Name', 'Email', 'City'].map((field) => ({ field, required: true }))
      const form = { table: 'Customers', name: 'Become a customer', open: false, questions }
      await edit(open, 'A form for new customers', { edit: 'addForm', ...form })
      const { forms } = await look('read_base', { base: open.base })
      assert.equal(forms[0].questions.length, 3)
    },
    'make a workflow': async (open) => {
      await learn('addWorkflow')
      const steps = [{ kind: 'comment', text: 'Please thank {Customer}' }]
      const filter = rules({ field: 'Stage', test: 'is', value: 'Paid' })
      const flow = { table: 'Orders', name: 'Say thanks', when: 'matches', filter, steps }
      await edit(open, 'Thank who paid', { edit: 'addWorkflow', ...flow })
      const { workflows } = await look('read_base', { base: open.base })
      assert.equal(workflows[0].steps.length, 1)
    },
  }

  const cases = []
  for (let at = 1; at <= BASES; at++) {
    const made = madeUp(),
      title = `Tea shop ${String(at).padStart(2, '0')}`
    const { base, revision } = await look('create_base', { title })
    const choice = (name: string, options: readonly string[]) => ({ name, kind: 'choice', options })
    const kinds = { Amount: 'number', Due: 'date', Note: 'text' }
    const fill = {
      ...{ base, revision, says: 'Set up' },
      edits: [
        {
          edit: 'addTable',
          name: 'Customers',
          fields: ['Name', 'Email', 'City'].map((name) => ({ name, kind: 'text' })),
        },
        {
          edit: 'addTable',
          name: 'Orders',
          fields: [
            { name: 'Name', kind: 'text' },
            { name: 'Customer', kind: 'link', table: 'Customers', single: true },
            choice('Owner', owners),
            choice('Stage', stages),
            ...Object.entries(kinds).map(([name, kind]) => ({ name, kind })),
          ],
        },
        { edit: 'addRecords', table: 'Customers', records: recordsOf(made.customers) },
        { edit: 'addRecords', table: 'Orders', records: recordsOf(made.orders) },
      ],
    }
    await look('edit_base', fill)
    for (const [job, run] of Object.entries(jobs)) {
      used = { read: 0, sent: 0, calls: 0 }
      // Every conversation starts with finding the base and what is in it.
      const { bases } = await use('list_bases', { text: title })
      const now = await use('read_base', { base: bases[0].id })
      await run({ base, revision: now.revision, made })
      for (const [way, list] of Object.entries({ directly: tools, 'with Kit': forKit }))
        cases.push({
          id: `${job}, ${way}, base ${at}`,
          group: `${job}, ${way}`,
          from: `base ${at}`,
          ...(at % 3 === 0 && { held: true }),
          values: { all: said(list) + used.read + used.sent, tools: said(list), ...used },
        })
    }
  }
  // The shared tool shows groups for the main metric only.
  for (const [group, own] of Map.groupBy(cases, (one) => one.group)) {
    if (!group.endsWith('Kit')) continue
    const mean = (name: 'read' | 'sent' | 'calls') =>
      own.reduce((sum, { values }) => sum + values[name], 0) / own.length
    console.error(
      `${group.slice(0, -10)}: reads ${Math.round(mean('read'))}, sends ${Math.round(mean('sent'))}, ${mean('calls')} calls`,
    )
  }
  const characters = { unit: 'characters', better: 'lower' }
  const result = {
    benchmark: 'jobs',
    form: 'synthetic',
    question: 'How much must an agent read and write to do a routine job?',
    data: { source: 'evals/jobs.ts', version: '1, seed 7', licence: 'Apache-2.0' },
    subject: { name: 'agent-tables-sdk', version: BENCH_VERSION },
    run: { command: 'pnpm bench', machine: BENCH_MACHINE, at: new Date().toISOString(), model: null },
    metrics: {
      all: characters,
      tools: characters,
      read: characters,
      sent: characters,
      calls: { unit: 'calls', better: 'lower' },
    },
    main: 'all',
    cases,
  }
  writeFileSync(BENCH_OUT, JSON.stringify(result))
} finally {
  server.kill()
  rmSync(folder, { recursive: true, force: true })
}
