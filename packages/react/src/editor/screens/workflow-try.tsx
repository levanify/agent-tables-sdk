import {
  apps,
  hasRecord,
  idsFrom,
  isRefusal,
  type Json,
  nameOf,
  type RawEdit,
  type Refusal,
  refuse,
  request,
  type Script,
  type ScriptAnswer,
  type Shown,
  type Table,
  type Tried,
  tryOut,
  type Workflow,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { Picker } from '../../cells/picker.tsx'
import { PopupPress } from '../../controls/popup.tsx'
import { Press } from '../../controls/press.tsx'
import type { BaseHost, BaseView } from '../../host.ts'
import { messageOf } from '../../resource.ts'

/** Lets somebody choose records of a table from a list. */
function RecordPicker({
  now: { base },
  table,
  chosen,
  pick,
  says,
}: {
  readonly now: BaseView
  readonly table: Table
  readonly chosen: readonly string[]
  readonly pick: (records: readonly string[]) => void
  readonly says: string
}): ReactNode {
  const [first] = chosen,
    shown = first === undefined ? says : chosen.length > 1 ? `${chosen.length} records` : nameOf(base, table, first)
  const field = {
    id: 'f_record',
    name: table.name,
    order: 0,
    kind: 'link',
    table: table.id,
    mirror: '',
    holds: true,
  } as const
  return (
    <PopupPress icon="table" says={shown}>
      {(close) => <Picker base={base} field={field} value={[...chosen]} pick={pick} done={close} />}
    </PopupPress>
  )
}
const keyOf = ({ code, input }: Script): string => JSON.stringify([code, input])
/** Shows what the workflow would do, as it is on the screen now. Nothing is saved or sent. */
export function TryIt({
  host: { runScripts },
  now,
  table,
  draft,
  saving,
}: {
  readonly host: BaseHost
  readonly now: BaseView
  readonly table: Table
  readonly draft: Workflow
  /** The edit that would save the draft, if it differs from what is saved. */
  readonly saving: RawEdit | undefined
}): ReactNode {
  const [record, setRecord] = useState<string>(),
    [data, setData] = useState('{\n  "name": "Ada"\n}'),
    [tried, setTried] = useState<Tried | Refusal>(),
    [isBusy, setBusy] = useState(false)
  const needsRecord = hasRecord(draft.when),
    chosen = record !== undefined && table.records[record] !== undefined ? record : undefined
  const run = async (): Promise<Tried | Refusal> => {
    const at = new Date().toISOString(),
      { me, role } = now,
      context = { id: idsFrom('trying'), by: me.id, byName: me.name, isOwner: role === 'owner', now: at }
    const saved = saving === undefined ? undefined : request(now.base, [saving], context, role)
    if (isRefusal(saved) && saved.refused !== 'no_change') return saved
    const base = saved === undefined || isRefusal(saved) ? now.base : saved.base,
      answers = new Map<string, ScriptAnswer>()
    for (;;) {
      const until = performance.now() + 3_000
      const tried = tryOut(
        base,
        base.workflows[draft.id] ?? draft,
        { record: chosen, ...(draft.when === 'webhook' ? { data: JSON.parse(data) as Json } : {}) },
        {
          now: at,
          isLate: () => performance.now() > until,
          ...(runScripts === undefined ? {} : { answer: (script: Script) => answers.get(keyOf(script)) }),
        },
      )
      if (isRefusal(tried) || tried.wants === undefined || runScripts === undefined) return tried
      const { wants } = tried,
        gave = await runScripts(wants)
      for (const [index, script] of wants.entries())
        answers.set(keyOf(script), gave[index] ?? { problem: 'The server gave no answer' })
    }
  }
  const isJson = draft.when !== 'webhook' || parses(data)
  return (
    <section className="at-step" aria-label="Try it">
      <div className="ao-row">
        <h3>Try it</h3>
        {needsRecord ? (
          <RecordPicker
            now={now}
            table={table}
            chosen={chosen === undefined ? [] : [chosen]}
            pick={(ids) => {
              setRecord(ids.at(-1))
              setTried(undefined)
            }}
            says="Choose a record"
          />
        ) : null}
        <Press
          look="plain"
          says="Show what it would do"
          off={(needsRecord && chosen === undefined) || !isJson || isBusy}
          onPress={() => {
            setBusy(true)
            void run()
              .catch((error: unknown) => refuse('invalid', messageOf(error)))
              .then((next) => {
                setTried(next)
                setBusy(false)
              })
          }}
        />
      </div>
      <p className="ao-quiet">Nothing is saved or sent.</p>
      {draft.when !== 'webhook' ? null : (
        <label className="ao-field">
          The JSON that comes in
          <textarea
            className="ao-input"
            rows={4}
            value={data}
            onChange={(event) => setData(event.currentTarget.value)}
          />
          {isJson ? null : <span className="ao-wrong">This is not JSON yet.</span>}
        </label>
      )}
      <div aria-live="polite">
        {tried === undefined ? null : isRefusal(tried) ? (
          <p className="ao-wrong">{tried.message}</p>
        ) : (
          <>
            {tried.fits ? null : (
              <p className="ao-wrong">This record does not pass the rules, so it would not run. If it did:</p>
            )}
            {tried.steps.length === 0 && tried.problem === undefined ? <p>It has no steps yet.</p> : null}
            <ol className="at-tried">
              {tried.steps.map(({ says, shows = [] }, at) => (
                <li key={at}>
                  {says}
                  {shows.length === 0 ? null : (
                    <ul>
                      {shows.map((one, index) => (
                        <li key={index}>{inWords(one)}</li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
            {tried.problem === undefined ? null : (
              <p className="ao-wrong">It would stop here and do nothing: {tried.problem}</p>
            )}
          </>
        )}
      </div>
    </section>
  )
}
function parses(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}
function valueInWords(value: Json): string {
  if (value === null) return 'blank'
  if (Array.isArray(value)) return value.map((one: Json) => valueInWords(one)).join(', ')
  if (typeof value === 'object') return 'name' in value ? String(value.name) : JSON.stringify(value)
  return value === true ? 'yes' : String(value)
}
function inWords(one: Shown): string {
  switch (one.did) {
    case 'commented':
      return `${one.record}: “${one.text}”`
    case 'sent': {
      const headers = Object.entries(one.headers).map(([name, value]) => `${name}: ${value}`)
      return [`${one.method} ${one.url}`, ...headers, one.body ?? ''].filter((line) => line !== '').join('\n')
    }
    case 'emailed':
      return [`To ${one.to}`, one.subject, one.text, one.problem ?? ''].filter((line) => line !== '').join('\n')
    case 'posted': {
      const fields = apps[one.app].fields.flatMap(({ key, name }) =>
        (one.fields[key] ?? '') === '' ? [] : [`${name}: ${one.fields[key]}`],
      )
      return [...fields, one.problem ?? ''].filter((line) => line !== '').join('\n')
    }
    case 'gave':
      return `Output: ${JSON.stringify(one.output)}`
    default: {
      const values = Object.entries(one.values ?? {}).map(([name, value]) => `${name} is ${valueInWords(value)}`)
      return [one.record, ...values].join(' · ')
    }
  }
}

/** Runs the workflow by hand on chosen records. */
export function RunByHand({
  host,
  now,
  table,
  workflow,
  isSaved,
}: {
  readonly host: BaseHost
  readonly now: BaseView
  readonly table: Table
  readonly workflow: Workflow
  readonly isSaved: boolean
}): ReactNode {
  const [records, setRecords] = useState<readonly string[]>([]),
    [says, setSays] = useState<string>(),
    { press } = host
  if (press === undefined) return null
  const chosen = records.filter((id) => table.records[id] !== undefined)
  const run = () => {
    setSays('Running')
    void press(workflow.id, chosen).then(
      () => setSays(`Done for ${chosen.length} ${chosen.length === 1 ? 'record' : 'records'}`),
      (error: unknown) => setSays(error instanceof Error ? error.message : 'That did not work'),
    )
  }
  return (
    <section className="at-step" aria-label="Run it">
      <div className="ao-row">
        <h3>Run it</h3>
        <RecordPicker now={now} table={table} chosen={chosen} pick={setRecords} says="Choose records" />
        <Press look="main" says="Run" off={chosen.length === 0 || !workflow.on || !isSaved} onPress={run} />
      </div>
      <p className="ao-quiet" role="status">
        {says ??
          (!isSaved ? 'Save it first.' : workflow.on ? 'This changes the records you choose.' : 'Turn it on first.')}
      </p>
    </section>
  )
}
