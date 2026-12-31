import {
  atLeast,
  type Base,
  type ButtonWidget,
  type Dashboard,
  type FormWidget,
  filesIn,
  type HeaderWidget,
  type HeldFile,
  isPicture,
  type Json,
  type Only,
  packFile,
  pagesFor,
  safeAddress,
  type Table,
  type Value,
  writable,
} from '@agent-tables/engine'
import { Effect } from 'effect'
import { type ReactNode, useRef, useState } from 'react'
import { type MayWrite, useMayWrite } from '../../cells/base-now.ts'
import { DraftValue } from '../../cells/draft.tsx'
import { keepFiles } from '../../cells/files-input.tsx'
import type { Act } from '../../cells/input.tsx'
import { Icon } from '../../controls/icon.tsx'
import { type BaseHost, type BaseView, newId } from '../../host.ts'
import { program, useProgram } from '../../program.ts'
import { attempt, tried } from '../../resource.ts'
import { roleNames } from '../../words/names.ts'
import { say, sayCount, sayList } from '../../words/say.ts'
import { FilesAnswer } from '../form-answers.tsx'
import { start, update } from './page-form-state.ts'
import type { OpenRecord } from './record-list.tsx'

/** What the parts of a page have in common. */
export interface OnPage {
  readonly host: BaseHost
  readonly act: Act
  readonly now: BaseView
  readonly page: Dashboard
  readonly openRecord: OpenRecord
  readonly goTo: (page: string) => void
}
export const onlyEditors = () => say('Only people who may edit this base can do this.')

/** Why something that sets these fields does not work for somebody. The server checks the same. */
export function lockedOf(table: Table | undefined, fields: readonly string[], mayWrite: MayWrite): string | undefined {
  const locked = fields.flatMap((id) => {
    const field = table?.fields[id]
    return table === undefined || field === undefined || mayWrite(table, field) ? [] : [field.name]
  })
  return locked.length === 0
    ? undefined
    : say('You cannot change {fields}, which this sets.', { fields: sayList(locked) })
}

export const HeaderShow = ({ title, text, color }: HeaderWidget): ReactNode => (
  <div className="at-page-head" data-color={color}>
    <h2>{title}</h2>
    {text === undefined ? null : <p>{text}</p>}
  </div>
)

/** The record that a widget works on, as a link in what it adds. */
const linkTo = (only: Only | undefined): Readonly<Record<string, Json>> =>
  only?.link === undefined || only.record === undefined ? {} : { [only.link]: [only.record] }

export function ButtonShow({
  host,
  act,
  now: { base, role, me },
  goTo,
  widget: { title, text, does, follows },
  only,
}: OnPage & { readonly widget: ButtonWidget; readonly only: Only | undefined }): ReactNode {
  const [state, setState] = useState<'ready' | 'busy' | 'done'>('ready'),
    [problem, setProblem] = useState<string>(),
    mayWrite = useMayWrite()
  const sets =
      does.kind !== 'add' ? [] : [...Object.keys(does.values), ...(follows?.link === undefined ? [] : [follows.link])],
    locked =
      does.kind === 'add' && atLeast(role, 'editor') ? lockedOf(base.tables[does.table], sets, mayWrite) : undefined
  const off =
    locked ?? whyOff(base, role, does, host.press !== undefined, follows !== undefined && only?.record === undefined)
  const press = () => {
    setProblem(undefined)
    if (does.kind === 'page') return goTo(does.page)
    if (does.kind === 'add') {
      const table = base.tables[does.table]
      if (table === undefined) return
      const values = { ...writable(base, table, does.values, me.id), ...linkTo(only) }
      if (act([{ edit: 'addRecords', table: table.id, records: [{ values }] }], title)) setState('done')
      return
    }
    const { press } = host
    if (does.kind !== 'run' || press === undefined) return
    setState('busy')
    attempt(
      () => press(does.workflow, only?.record === undefined ? [] : [only.record]),
      () => setState('done'),
      (why) => {
        setState('ready')
        setProblem(why)
      },
    )
  }
  const address = does.kind === 'open' ? safeAddress(does.address) : undefined
  return (
    <div className="at-page-button">
      {address !== undefined ? (
        <a className="ao-press" data-look="main" href={address} target="_blank" rel="noreferrer noopener">
          {title}
        </a>
      ) : (
        <button
          type="button"
          className="ao-press"
          data-look="main"
          disabled={off !== undefined || state === 'busy'}
          onClick={press}
        >
          {title}
        </button>
      )}
      {text === undefined ? null : <p className="ao-quiet">{text}</p>}
      <p className={problem === undefined ? 'ao-quiet' : 'ao-wrong'} role="status">
        {problem ??
          off ??
          (state === 'busy'
            ? say('Running')
            : state !== 'done'
              ? null
              : does.kind === 'add'
                ? say('Added.')
                : say('Started.'))}
      </p>
    </div>
  )
}
/** Why a button cannot be pressed now. The server checks the same. */
function whyOff(
  base: Base,
  role: BaseView['role'],
  does: ButtonWidget['does'],
  canRun: boolean,
  isWaiting: boolean,
): string | undefined {
  if (does.kind === 'open') return undefined
  if (does.kind === 'page') {
    const page = base.dashboards[does.page]
    return page?.role === undefined || pagesFor(base, role).includes(page)
      ? undefined
      : say('That page is for people with the role {role}.', { role: roleNames()[page.role] })
  }
  if (!atLeast(role, 'editor')) return onlyEditors()
  if (does.kind === 'run' && !canRun) return say('Workflows run on the server, and there is none here.')
  return isWaiting ? say('Choose a record first.') : undefined
}

const isBlank = (value: Json | undefined): boolean =>
  value === undefined ||
  value === null ||
  value === '' ||
  value === false ||
  (Array.isArray(value) && value.length === 0)
const previewsOf = ({ files: home }: BaseHost, files: readonly HeldFile[]): Readonly<Record<string, string>> =>
  Object.fromEntries(
    files.flatMap((file) => {
      const address = isPicture(file) ? home?.address(file) : undefined
      return address === undefined ? [] : [[file.id, address]]
    }),
  )
/** Adds a record without leaving the page. */
export function FormShow({
  host,
  act,
  now: { base, role, me },
  widget,
  only,
}: OnPage & { readonly widget: FormWidget; readonly only: Only | undefined }): ReactNode {
  const form = useRef<HTMLFormElement>(null)
  const [{ answers, isChecked, added, adding }, tell] = useProgram(() =>
      program(start, update, (command, tell) => {
        switch (command.do) {
          case 'add files': {
            const told = (files: readonly HeldFile[]) => tell({ is: 'files added', field: command.field, files })
            return Effect.match(
              tried(() => keepFiles(host, command.files)),
              { onSuccess: told, onFailure: () => told([]) },
            )
          }
          case 'say':
            return Effect.sync(() => host.say(command.text))
          case 'show wrong':
            return Effect.sync(() =>
              requestAnimationFrame(() =>
                form.current
                  ?.querySelector<HTMLElement>('[data-wrong="true"] :is(input, select, textarea, button)')
                  ?.focus(),
              ),
            )
        }
      }),
    ),
    mayWrite = useMayWrite()
  const table = base.tables[widget.table]
  if (table === undefined) return null
  const asked = widget.fields.flatMap(({ field: id, label, required }) => {
      const field = table.fields[id]
      // What they cannot write is not asked, unless the record is worth nothing without it.
      return field === undefined || !(required || mayWrite(table, field))
        ? []
        : [{ field: label === undefined ? field : { ...field, name: label }, required, isBlank: isBlank(answers[id]) }]
    }),
    isEditor = atLeast(role, 'editor'),
    sets = [
      ...asked.map(({ field }) => field.id),
      ...Object.keys(widget.values ?? {}),
      ...(widget.follows?.link === undefined ? [] : [widget.follows.link]),
    ],
    locked = isEditor ? lockedOf(table, sets, mayWrite) : undefined,
    mayEdit = isEditor && locked === undefined,
    isWaiting = widget.follows !== undefined && only?.record === undefined
  const filesOf = (id: string) => filesIn(answers[id] as Value | undefined)
  const send = () => {
    if (asked.some((one) => one.required && one.isBlank)) return tell({ is: 'not whole' })
    const given = Object.fromEntries(
        asked.flatMap(({ field, isBlank }) => (isBlank ? [] : [[field.id, answers[field.id] as Json]])),
      ),
      values = {
        ...writable(base, table, widget.values ?? ({} as Record<string, Value>), me.id),
        ...given,
        ...linkTo(only),
      }
    const edits = [{ edit: 'addRecords', table: table.id, records: [{ id: `r_${newId()}`, values }] }]
    return act(edits, `Add to ${table.name}`) ? tell({ is: 'sent' }) : undefined
  }
  return (
    <form
      ref={form}
      className="at-page-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <fieldset key={added} disabled={!mayEdit}>
        {asked.map(({ field, required, isBlank }) => (
          <div key={field.id} className="ao-field" data-wrong={isChecked && required && isBlank}>
            <span>
              {field.name}
              {required ? <span aria-hidden="true"> *</span> : null}
            </span>
            {field.kind === 'files' ? (
              <FilesAnswer
                question={{ field: field.id, required }}
                label={required ? say('{label}, needed', { label: field.name }) : field.name}
                files={filesOf(field.id)}
                previews={previewsOf(host, filesOf(field.id))}
                isAdding={adding === field.id}
                isBusy={adding !== undefined}
                problem={undefined}
                add={
                  host.files === undefined
                    ? undefined
                    : (files) => tell({ is: 'add files', field: field.id, files, has: filesOf(field.id).length })
                }
                remove={({ id }) =>
                  tell({
                    is: 'answer',
                    field: field.id,
                    value: filesOf(field.id)
                      .filter((file) => file.id !== id)
                      .map(packFile),
                  })
                }
              />
            ) : (
              <DraftValue
                base={base}
                table={table}
                field={required ? { ...field, name: say('{label}, needed', { label: field.name }) } : field}
                value={answers[field.id]}
                save={(value) => tell({ is: 'answer', field: field.id, value })}
              />
            )}
            {isChecked && required && isBlank ? (
              <span className="ao-wrong" role="alert">
                {say('This one is needed')}
              </span>
            ) : null}
          </div>
        ))}
      </fieldset>
      <div className="ao-row">
        <button
          type="submit"
          className="ao-press"
          data-look="main"
          disabled={!mayEdit || isWaiting || adding !== undefined}
        >
          {widget.button ?? say('Add')}
        </button>
        <span className="ao-quiet" role="status">
          {!mayEdit ? (
            (locked ?? onlyEditors())
          ) : isWaiting ? (
            say('Choose a record first.')
          ) : added === 0 ? null : (
            <>
              <Icon name="check" /> {sayCount(added, 'Added.', '{count} records added.')}
            </>
          )}
        </span>
      </div>
    </form>
  )
}
