import { type Base, type Dashboard, inOrder, needsRecord, type Widget } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { Dialog } from '../../controls/dialog.tsx'
import { say } from '../../words/say.ts'
import { Rules } from '../dialogs/rules.tsx'
import { ChartParts, Choose, missingIn, TopInput } from './chart-fields.tsx'
import { kindNames } from './names.ts'
import { type Draft, type FinishedWidget, finished, isChartKind, type SetPart } from './widget-draft.ts'
import { ButtonParts, Colors, Fields, FollowPart, FormParts, ReviewParts, SortPart } from './widget-parts.tsx'

const groups = (): readonly (readonly [name: string, kinds: readonly Widget['kind'][]])[] => [
  [say('To work with'), ['review', 'form', 'button']],
  [say('To read'), ['header', 'text', 'list', 'number', 'gauge', 'pivot']],
]
const drawn = (Object.keys(kindNames()) as Widget['kind'][]).filter(
  (kind) => !groups().some(([, all]) => all.includes(kind)),
)

export function WidgetDialog({
  base,
  page,
  start,
  save,
  close,
}: {
  readonly base: Base
  readonly page: Dashboard
  readonly start: Draft
  readonly save: (widget: FinishedWidget) => boolean
  readonly close: () => void
}): ReactNode {
  const [draft, setDraft] = useState(start),
    [problem, setProblem] = useState<string>()
  const { kind } = draft,
    table = draft.table === undefined ? undefined : base.tables[draft.table],
    hasTable = kind !== 'text' && kind !== 'header' && kind !== 'button',
    about = draft.does?.kind === 'add' ? base.tables[draft.does.table] : hasTable ? table : undefined
  const change = (next: Partial<Draft>) => setDraft({ ...draft, ...next })
  /** Sets a part, or takes it away. */
  const set: SetPart = (part, value) => {
    const { [part]: _was, ...rest } = draft
    setDraft((value === undefined ? rest : { ...rest, [part]: value }) as Draft)
  }
  const missing = (): string | undefined => {
    if (kind === 'button') {
      if (draft.title.trim() === '') return say('Say what the button does in its title')
      const { does } = draft
      if (does === undefined) return say('Choose what the button does')
      if (Object.values(does).includes('')) return say('Choose what the button works on')
      const workflow = does.kind === 'run' ? base.workflows[does.workflow] : undefined
      return workflow !== undefined && draft.follows === undefined && needsRecord(workflow)
        ? say('{name} works on a record, so choose the review that the button follows', { name: workflow.name })
        : undefined
    }
    if (draft.title.trim() === '' && kind !== 'text') return say('Give it a title')
    if (!hasTable) return undefined
    if (table === undefined) return say('Choose a table')
    if (kind === 'form' && draft.fields?.length === 0) return say('Choose the fields to ask for')
    if (draft.buttons?.some(({ label, values }) => label.trim() === '' || Object.keys(values).length === 0))
      return say('Every button needs a name and a value to set')
    return isChartKind(kind) ? missingIn({ ...draft, kind }) : undefined
  }
  const finish = () => {
    const wrong = missing()
    if (wrong !== undefined) return setProblem(wrong)
    return save(finished(draft, table)) ? close() : setProblem(say('This could not be saved'))
  }
  return (
    <Dialog
      title={start.id === undefined ? say('Add to the page') : say('Change')}
      close={close}
      done={finish}
      problem={problem}
      wide
    >
      <label className="ao-field">
        {kind === 'button' ? say('What the button says') : say('Title')}
        <input
          className="ao-input"
          autoFocus
          maxLength={200}
          value={draft.title}
          onChange={(event) => change({ title: event.currentTarget.value })}
        />
      </label>
      <div className="ao-pair">
        <label className="ao-field">
          {say('Shown as')}
          <select
            className="ao-input"
            value={kind}
            onChange={(event) => {
              // Fields that a review shows may not be ones that a form can ask for, so each starts afresh.
              const { fields: _fields, ...rest } = draft
              setDraft({ ...rest, kind: event.currentTarget.value as Widget['kind'] })
            }}
          >
            {[...groups(), [say('Charts'), drawn] as const].map(([name, kinds]) => (
              <optgroup key={name} label={name}>
                {kinds.map((one) => (
                  <option key={one} value={one}>
                    {kindNames()[one]}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {!hasTable ? null : (
          <Choose
            says={kind === 'form' ? say('Adds a record to') : say('Records of')}
            value={draft.table}
            options={inOrder(base.tables).map(({ id, name }) => [id, name])}
            change={(next) => {
              const { id, title, wide, place } = draft
              setDraft({
                title,
                kind,
                measure: { how: 'count' },
                ...(id === undefined ? {} : { id }),
                ...(wide === undefined ? {} : { wide }),
                ...(place === undefined ? {} : { place }),
                ...(next === undefined ? {} : { table: next }),
              })
            }}
          />
        )}
      </div>
      {kind !== 'text' && kind !== 'header' && kind !== 'button' ? null : (
        <label className="ao-field">
          {kind === 'text' ? say('Text, in Markdown') : say('A line below it, if you like')}
          <textarea
            className="ao-input"
            rows={kind === 'text' ? 10 : 2}
            maxLength={kind === 'text' ? 20_000 : 2_000}
            value={draft.text ?? ''}
            onChange={(event) => change({ text: event.currentTarget.value })}
          />
        </label>
      )}
      {kind !== 'header' ? null : (
        <Colors says={say('Color')} value={draft.color} change={(color) => set('color', color)} />
      )}
      {kind === 'button' ? <ButtonParts base={base} page={page} draft={draft} set={set} /> : null}
      {!hasTable || table === undefined ? null : (
        <>
          {isChartKind(kind) ? (
            <ChartParts
              base={base}
              table={table}
              draft={{ ...draft, kind }}
              set={set as Parameters<typeof ChartParts>[0]['set']}
            />
          ) : null}
          {kind === 'list' ? (
            <>
              <Fields table={table} draft={draft} set={set} />
              <SortPart table={table} draft={draft} set={set} />
              <TopInput value={draft.top} change={(top) => set('top', top)} />
            </>
          ) : null}
          {kind === 'review' ? <ReviewParts base={base} table={table} draft={draft} set={set} /> : null}
          {kind === 'form' ? <FormParts base={base} table={table} draft={draft} set={set} /> : null}
          {kind === 'form' ? null : (
            <div className="ao-field">
              {say('Only records that pass')}
              <Rules base={base} table={table} filter={draft.filter} change={(filter) => change({ filter })} />
            </div>
          )}
        </>
      )}
      <FollowPart base={base} page={page} table={about} draft={draft} set={set} />
    </Dialog>
  )
}
