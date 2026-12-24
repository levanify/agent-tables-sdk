import {
  type Base,
  type Column,
  columnMade,
  columnsFor,
  fieldsOf,
  headingsOf,
  type Input,
  importInto,
  isRefusal,
  readCsv,
  type Table,
} from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { useMayBuild, useMayWrite } from '../../cells/base-now.ts'
import type { Act } from '../../cells/input.tsx'
import { DropFiles } from '../../controls/choose-files.tsx'
import { Dialog } from '../../controls/dialog.tsx'
import { Press } from '../../controls/press.tsx'
import { kindNames } from '../fields.ts'
import { readTableFile, type TableFile, tableFiles } from '../read-file.ts'

const samples = 3,
  problemsShown = 5
const many = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

/** Brings rows of a file, or rows copied from a spreadsheet, into a table that is there already. */
export function ImportDialog({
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
  const [file, setFile] = useState<TableFile>(),
    [problem, setProblem] = useState<string>()
  const read = async (chosen: File) => {
    const next = await readTableFile(chosen)
    if (isRefusal(next)) setProblem(next.message)
    else if (next.sheets.length === 0) setProblem('There is nothing in this file')
    else {
      setProblem(undefined)
      setFile(next)
    }
  }
  if (file !== undefined)
    return <Mapping act={act} base={base} table={table} file={file} back={() => setFile(undefined)} close={close} />
  return (
    <Dialog title={`Import into ${table.name}`} close={close} problem={problem}>
      <DropFiles
        says="Choose a CSV, TSV or Excel file"
        accept={tableFiles}
        onFiles={([chosen]) => {
          if (chosen !== undefined) void read(chosen)
        }}
      />
      <label className="ao-field">
        Or paste rows from a spreadsheet, with their headings
        <textarea
          className="ao-input"
          rows={4}
          value=""
          onChange={(event) => {
            const rows = readCsv(event.currentTarget.value)
            if (rows.length > 0) setFile({ sheets: [{ name: 'Pasted', rows }], isTyped: false })
          }}
        />
      </label>
    </Dialog>
  )
}
type Rows = readonly (readonly Input[])[]
function Mapping({
  act,
  base,
  table,
  file: { sheets, isTyped },
  back,
  close,
}: {
  readonly act: Act
  readonly base: Base
  readonly table: Table
  readonly file: TableFile
  readonly back: () => void
  readonly close: () => void
}): ReactNode {
  const [sheet, setSheet] = useState(0),
    [hasHeadings, setHeadings] = useState(true),
    /** Only what the person chose. The other columns go to the field of the same name. */
    [chosen, setChosen] = useState<Readonly<Record<number, Column | null>>>({}),
    [match, setMatch] = useState(''),
    mayWrite = useMayWrite(),
    mayBuild = useMayBuild()
  const given = sheets[sheet]?.rows ?? [],
    width = given.reduce((most, row) => Math.max(most, row.length), 0),
    names = headingsOf(hasHeadings ? (given[0] ?? []) : [], width),
    rows: Rows = [names, ...(hasHeadings ? given.slice(1) : given)]
  const fields = fieldsOf(table).filter((field) => mayWrite(table, field)),
    isOpen = (column: Column) =>
      column !== undefined && ('field' in column ? fields.some(({ id }) => id === column.field) : mayBuild),
    guessed = columnsFor(table, names).map((column) => (isOpen(column) ? column : undefined)),
    columns = names.map((_, at): Column => {
      const own = chosen[at]
      return own === undefined ? guessed[at] : (own ?? undefined)
    })
  const used = columns.flatMap((column) => (column !== undefined && 'field' in column ? [column.field] : [])),
    by = used.includes(match) ? match : undefined,
    plan = importInto(base, table.id, rows, columns, by)
  const pick = (at: number, to: string) =>
    setChosen({
      ...chosen,
      // A field takes one column, so the one that had it before is left out.
      ...Object.fromEntries(
        columns.flatMap((column, other) =>
          other !== at && column !== undefined && 'field' in column && column.field === to ? [[other, null]] : [],
        ),
      ),
      [at]: to === '' ? null : to === 'new' ? columnMade(table, rows, at, isTyped) : { field: to },
    })
  const start = () => {
    setChosen({})
    setMatch('')
  }
  return (
    <Dialog
      title={`Import into ${table.name}`}
      wide
      close={close}
      doneSays="Import"
      problem={isRefusal(plan) ? plan.message : undefined}
      done={() => {
        if (isRefusal(plan)) return
        const total = plan.added + plan.changed
        if (
          plan.edits.length === 0 ||
          act(plan.edits, `Import ${many(total, 'record')} into ${table.name}`.slice(0, 300))
        )
          close()
      }}
    >
      <div className="ao-row">
        <span className="at-tick">
          {sheets.length === 1 ? null : (
            <label className="at-tick">
              Sheet
              <select
                className="ao-input"
                value={sheet}
                onChange={(event) => {
                  setSheet(Number(event.currentTarget.value))
                  start()
                }}
              >
                {sheets.map(({ name }, at) => (
                  <option key={name} value={at}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="at-tick">
            <input
              type="checkbox"
              checked={hasHeadings}
              onChange={(event) => {
                setHeadings(event.currentTarget.checked)
                start()
              }}
            />
            The first row has the headings
          </label>
        </span>
        <Press says="Another file" onPress={back} />
      </div>
      <div className="at-import">
        <table>
          <thead>
            <tr>
              <th scope="col">Column</th>
              <th scope="col">Goes to</th>
              <th scope="col">First values</th>
            </tr>
          </thead>
          <tbody>
            {columns.map((column, at) => (
              <tr key={at}>
                <th scope="row">{names[at]}</th>
                <td>
                  <select
                    className="ao-input"
                    aria-label={`Where ${names[at]} goes`}
                    value={column === undefined ? '' : 'make' in column ? 'new' : column.field}
                    onChange={(event) => pick(at, event.currentTarget.value)}
                  >
                    <option value="">Leave out</option>
                    {!mayBuild ? null : (
                      <option value="new">
                        {column !== undefined && 'make' in column
                          ? `New field: ${column.make.name} (${kindNames[column.make.kind]})`
                          : 'New field'}
                      </option>
                    )}
                    {fields.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="ao-quiet">
                  {rows
                    .slice(1, samples + 1)
                    .map((row) => String(row[at] ?? ''))
                    .filter((text) => text !== '')
                    .join(' · ')
                    .slice(0, 120)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <label className="ao-field">
        Records that are in the table already
        <select className="ao-input" value={by ?? ''} onChange={(event) => setMatch(event.currentTarget.value)}>
          <option value="">Add every row as a new record</option>
          {fields
            .filter(({ id }) => used.includes(id))
            .map(({ id, name }) => (
              <option key={id} value={id}>
                Change the record with the same {name}
              </option>
            ))}
        </select>
      </label>
      {isRefusal(plan) ? null : (
        <div role="status">
          <p>
            <b>{many(plan.added, 'new record')}</b>
            {by === undefined ? null : `, ${plan.changed} changed, ${plan.same} the same as before`}
            {plan.problems.length === 0 ? '.' : `, and ${many(plan.problems.length, 'problem')}:`}
          </p>
          {plan.problems.length === 0 ? null : (
            <ul className="at-import-problems">
              {plan.problems.slice(0, problemsShown).map(({ line, message }, at) => (
                <li key={at}>
                  Row {hasHeadings ? line : line - 1}: {message}
                </li>
              ))}
              {plan.problems.length <= problemsShown ? null : <li>And {plan.problems.length - problemsShown} more</li>}
              <li className="ao-quiet">What does not fit is left blank.</li>
            </ul>
          )}
          {by === undefined ? null : <p className="ao-quiet">Blank cells in the file leave what is in the table.</p>}
        </div>
      )}
    </Dialog>
  )
}
