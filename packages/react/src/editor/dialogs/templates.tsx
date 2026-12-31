import {
  type Base,
  type Field,
  type FieldOf,
  fieldsOf,
  fitting,
  type Table,
  type Template,
  templatesOf,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { type Draft, DraftValues, drafted } from '../../cells/draft.tsx'
import type { Act } from '../../cells/input.tsx'
import { Dialog } from '../../controls/dialog.tsx'
import { IconPress, Press } from '../../controls/press.tsx'
import { newId } from '../../host.ts'
import { program, useProgram } from '../../program.ts'
import { say } from '../../words/say.ts'
import { update } from './template-state.ts'

/** The templates of a table: make, change and delete them. */
export function Templates({
  act,
  base,
  table,
  close,
}: {
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly close: () => void
}): ReactNode {
  const [writing, write] = useState<Template | 'new'>()
  const all = templatesOf(table)
  if (writing !== undefined)
    return (
      <TemplateDialog
        key={writing === 'new' ? 'new' : writing.id}
        act={act}
        base={base}
        table={table}
        template={writing === 'new' ? undefined : writing}
        close={() => write(undefined)}
      />
    )
  return (
    <Dialog title={say('Templates of {name}', { name: table.name })} close={close}>
      {all.length === 0 ? (
        <p className="ao-quiet">{say('A template is a set of values that new records start with.')}</p>
      ) : null}
      <ul className="ao-list">
        {all.map((template) => (
          <li key={template.id} className="ao-row">
            <span className="at-cut">{template.name}</span>
            <Press says={say('Change')} onPress={() => write(template)} />
            <IconPress
              icon="bin"
              says={say('Delete {name}', { name: template.name })}
              onPress={() =>
                act([{ edit: 'deleteTemplate', table: table.id, template: template.id }], `Delete ${template.name}`)
              }
            />
          </li>
        ))}
      </ul>
      <Press icon="plus" says={say('New template')} look="plain" onPress={() => write('new')} />
    </Dialog>
  )
}
const draftOf = (base: Base, table: Table, values: Template['values']): Draft =>
  Object.fromEntries(
    fitting(base, table, values).map(([field, value]) => [field.id, drafted(field as Field, value as Draft[string])]),
  )
function TemplateDialog({
  act,
  base,
  table,
  template,
  close,
}: {
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly template: Template | undefined
  readonly close: () => void
}): ReactNode {
  const links = fieldsOf(table).filter((field): field is FieldOf<'link'> => field.kind === 'link')
  const targetOf = (link: string) => {
    const field = links.find(({ id }) => id === link)
    return field === undefined ? undefined : base.tables[field.table]
  }
  const [{ name, values, linked, problem }, tell] = useProgram(() =>
    program(
      {
        name: template?.name ?? '',
        values: template === undefined ? {} : draftOf(base, table, template.values),
        linked: (template?.linked ?? []).flatMap(({ field, values }) => {
          const target = targetOf(field)
          return target === undefined ? [] : [{ key: newId(), field, values: draftOf(base, target, values) }]
        }),
        problem: undefined,
      },
      update,
    ),
  )
  const save = () => {
    if (name.trim() === '') return tell({ is: 'refused', problem: say('Give the template a name') })
    const parts = {
      table: table.id,
      name: name.trim(),
      values,
      linked: linked.map(({ field, values }) => ({ field, values })),
    }
    const done =
      template === undefined
        ? act([{ edit: 'addTemplate', ...parts }], `Add the template ${name}`)
        : act([{ edit: 'changeTemplate', template: template.id, ...parts }], `Change the template ${name}`)
    return done ? close() : undefined
  }
  return (
    <Dialog
      title={template === undefined ? say('New template') : say('Change {name}', { name: template.name })}
      wide
      close={close}
      done={save}
      problem={problem}
    >
      <label className="ao-field">
        {say('Name')}
        <input
          className="ao-input"
          autoFocus
          maxLength={200}
          value={name}
          onChange={(event) => tell({ is: 'name', name: event.currentTarget.value })}
        />
      </label>
      <h3 className="ao-panel-title">{say('A new record starts with')}</h3>
      <DraftValues base={base} table={table} values={values} change={(next) => tell({ is: 'values', values: next })} />
      {linked.map(({ key, field, values }) => {
        const target = targetOf(field)
        return target === undefined ? null : (
          <section key={key} className="ao-thread" aria-label={say('A new record in {name}', { name: target.name })}>
            <div className="ao-row">
              <span>
                {say('And a new record in {table}, linked by {field}', {
                  table: target.name,
                  field: table.fields[field]?.name ?? '',
                })}
              </span>
              <IconPress
                icon="close"
                says={say('Leave this record out')}
                onPress={() => tell({ is: 'leave out', key })}
              />
            </div>
            <DraftValues
              base={base}
              table={target}
              values={values}
              change={(next) => tell({ is: 'linked values', key, values: next })}
            />
          </section>
        )
      })}
      {links.length === 0 ? null : (
        <select
          className="ao-input"
          aria-label={say('Also add a linked record')}
          value=""
          onChange={(event) => tell({ is: 'add linked', key: newId(), field: event.currentTarget.value })}
        >
          <option value="">{say('Also add a linked record')}</option>
          {links.map(({ id, name }) => (
            <option key={id} value={id}>
              {say('In {name}', { name })}
            </option>
          ))}
        </select>
      )}
    </Dialog>
  )
}
