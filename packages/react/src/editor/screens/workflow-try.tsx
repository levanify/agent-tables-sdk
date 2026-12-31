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
import { Effect } from 'effect'
import { type ReactNode, useState } from 'react'
import { Picker } from '../../cells/picker.tsx'
import { PopupPress } from '../../controls/popup.tsx'
import { Press } from '../../controls/press.tsx'
import type { BaseHost, BaseView } from '../../host.ts'
import { program, useProgram } from '../../program.ts'
import { attempt, tried as tryPromised } from '../../resource.ts'
import { say, sayCount, sayHeard } from '../../words/say.ts'
import { readData, start, update, type What } from './try-state.ts'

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
    shown =
      first === undefined
        ? says
        : chosen.length > 1
          ? sayCount(chosen.length, '{count} record', '{count} records')
          : nameOf(base, table, first)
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
/** Tries it on the base as it would be once the draft is saved. Scripts run where the base lives. */
async function outcomeOf(
  { now, draft, saving, record }: What,
  data: Json | undefined,
  runScripts: BaseHost['runScripts'],
): Promise<Tried | Refusal> {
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
      { record, ...(data === undefined ? {} : { data }) },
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
      answers.set(keyOf(script), gave[index] ?? { problem: say('The server gave no answer') })
  }
}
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
  const [{ record, data, tried, isBusy }, tell] = useProgram(() =>
      program(start, update, ({ what, data }, tell) =>
        tryPromised(() => outcomeOf(what, data, runScripts)).pipe(
          Effect.catch((why) => Effect.succeed(refuse('invalid', why))),
          Effect.andThen((gave) => Effect.sync(() => tell({ is: 'tried', gave }))),
        ),
      ),
    ),
    needsRecord = hasRecord(draft.when),
    chosen = record !== undefined && table.records[record] !== undefined ? record : undefined
  const isJson = draft.when !== 'webhook' || readData(data) !== undefined
  return (
    <section className="at-step" aria-label={say('Try it')}>
      <div className="ao-row">
        <h3>{say('Try it')}</h3>
        {needsRecord ? (
          <RecordPicker
            now={now}
            table={table}
            chosen={chosen === undefined ? [] : [chosen]}
            pick={(ids) => tell({ is: 'pick record', record: ids.at(-1) })}
            says={say('Choose a record')}
          />
        ) : null}
        <Press
          look="plain"
          says={say('Show what it would do')}
          off={(needsRecord && chosen === undefined) || !isJson || isBusy}
          onPress={() => tell({ is: 'try', what: { now, draft, saving, record: chosen } })}
        />
      </div>
      <p className="ao-quiet">{say('Nothing is saved or sent.')}</p>
      {draft.when !== 'webhook' ? null : (
        <label className="ao-field">
          {say('The JSON that comes in')}
          <textarea
            className="ao-input"
            rows={4}
            value={data}
            onChange={(event) => tell({ is: 'type', data: event.currentTarget.value })}
          />
          {isJson ? null : <span className="ao-wrong">{say('This is not JSON yet.')}</span>}
        </label>
      )}
      <div aria-live="polite">
        {tried === undefined ? null : isRefusal(tried) ? (
          <p className="ao-wrong">{sayHeard(tried.message)}</p>
        ) : (
          <>
            {tried.fits ? null : (
              <p className="ao-wrong">{say('This record does not pass the rules, so it would not run. If it did:')}</p>
            )}
            {tried.steps.length === 0 && tried.problem === undefined ? <p>{say('It has no steps yet.')}</p> : null}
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
              <p className="ao-wrong">
                {say('It would stop here and do nothing: {problem}', { problem: tried.problem })}
              </p>
            )}
          </>
        )}
      </div>
    </section>
  )
}
function valueInWords(value: Json): string {
  if (value === null) return say('blank')
  if (Array.isArray(value)) return value.map((one: Json) => valueInWords(one)).join(', ')
  if (typeof value === 'object') return 'name' in value ? String(value.name) : JSON.stringify(value)
  return value === true ? say('yes') : String(value)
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
      return [say('To {person}', { person: one.to }), one.subject, one.text, one.problem ?? '']
        .filter((line) => line !== '')
        .join('\n')
    case 'posted': {
      const fields = apps[one.app].fields.flatMap(({ key, name }) =>
        (one.fields[key] ?? '') === '' ? [] : [`${sayHeard(name)}: ${one.fields[key]}`],
      )
      return [...fields, one.problem ?? ''].filter((line) => line !== '').join('\n')
    }
    case 'gave':
      return say('Output: {value}', { value: JSON.stringify(one.output) })
    default: {
      const values = Object.entries(one.values ?? {}).map(([name, value]) =>
        say('{name} is {value}', { name, value: valueInWords(value) }),
      )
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
    setSays(say('Running'))
    attempt(
      () => press(workflow.id, chosen),
      () => setSays(sayCount(chosen.length, 'Done for {count} record', 'Done for {count} records')),
      setSays,
    )
  }
  return (
    <section className="at-step" aria-label={say('Run it')}>
      <div className="ao-row">
        <h3>{say('Run it')}</h3>
        <RecordPicker now={now} table={table} chosen={chosen} pick={setRecords} says={say('Choose records')} />
        <Press look="main" says={say('Run')} off={chosen.length === 0 || !workflow.on || !isSaved} onPress={run} />
      </div>
      <p className="ao-quiet" role="status">
        {says ??
          (!isSaved
            ? say('Save it first.')
            : workflow.on
              ? say('This changes the records you choose.')
              : say('Turn it on first.'))}
      </p>
    </section>
  )
}
