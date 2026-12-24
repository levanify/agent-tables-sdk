import { type ReactNode, useState } from 'react'
import { Press } from '../../controls/press.tsx'
import type { BaseHost, Run } from '../../host.ts'
import { say, sayCount, sayWhen } from '../../words/say.ts'

const timeOf = (at: string) => sayWhen(at, { dateStyle: 'medium', timeStyle: 'medium' })
const tookOf = (took: number): string =>
  took < 1_000
    ? say('{count} ms', { count: took })
    : took < 60_000
      ? sayCount(Number((took / 1_000).toFixed(1)), '{count} second', '{count} seconds')
      : sayCount(Math.round(took / 60_000), '{count} minute', '{count} minutes')
/** What a workflow did lately, each run with its steps. */
export function Runs({ host, workflow }: { readonly host: BaseHost; readonly workflow: string }): ReactNode {
  const [runs, setRuns] = useState<readonly Run[]>(),
    { runs: load } = host
  if (load === undefined) return null
  const show = () =>
    void load().then(
      (all) => setRuns(all.filter((run) => run.workflow === workflow)),
      (error: unknown) => host.say(error instanceof Error ? error.message : say('The runs could not be read')),
    )
  return (
    <section className="at-step" aria-label={say('What it did')}>
      <div className="ao-row">
        <h3>{say('What it did')}</h3>
        <Press says={runs === undefined ? say('Show') : say('Refresh')} onPress={show} />
      </div>
      {runs === undefined ? null : runs.length === 0 ? (
        <p className="ao-quiet">{say('It has not run yet.')}</p>
      ) : (
        <ul className="ao-list at-runs">
          {runs.map((run, index) => (
            <li key={`${run.at} ${index}`}>
              <OneRun run={run} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
function OneRun({ run: { at, records, problem, took, waiting = 0, steps = [] } }: { readonly run: Run }): ReactNode {
  const done = records === 0 ? say('Done') : sayCount(records, 'Done for {count} record', 'Done for {count} records')
  const says = problem ?? (waiting > 0 ? say('{count} still to send', { count: waiting }) : done),
    kind = problem !== null ? 'bad' : waiting > 0 ? 'warn' : 'good'
  return (
    <details>
      <summary>
        <span>{timeOf(at)}</span>
        <span className="ao-said" data-kind={kind}>
          {says}
        </span>
      </summary>
      <ol className="at-tried">
        {steps.map((step, index) => (
          <li key={index}>
            {step.says}
            {step.problem === undefined ? null : (
              <span className="ao-wrong">
                {' '}
                {step.problem}
                {step.again === undefined ? '' : `. ${say('Trying again at {when}', { when: timeOf(step.again) })}`}
              </span>
            )}
          </li>
        ))}
      </ol>
      {took === undefined || took === null ? null : (
        <p className="ao-quiet">{say('It took {time}.', { time: tookOf(took) })}</p>
      )}
    </details>
  )
}
