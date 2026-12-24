import {
  type FieldOf,
  type Found,
  type HeldFile,
  isRefusal,
  mostAsked,
  pictureTypes,
  type Question,
  type Refusal,
  sizeText,
} from '@agent-tables/engine'
import { type ReactNode, useId, useRef, useState } from 'react'
import { DropFiles } from '../controls/choose-files.tsx'
import { Icon } from '../controls/icon.tsx'
import { IconPress } from '../controls/press.tsx'
import { say, sayHeard } from '../words/say.ts'

const accepted = { any: '', pictures: pictureTypes.join(','), pdf: 'application/pdf,.pdf' } as const
/** What a file question takes, in words. */
function wish({ takes, most = mostAsked }: Question): string {
  if (takes === 'pictures') return most === 1 ? say('One picture') : say('Pictures, at most {most}', { most })
  if (takes === 'pdf') return most === 1 ? say('One PDF') : say('PDF files, at most {most}', { most })
  return most === 1 ? say('One file') : say('At most {most} files', { most })
}
/** The files of one answer. A picture is shown from the file itself, because nothing sent can be read back. */
export function FilesAnswer({
  question,
  label,
  files,
  previews,
  isAdding,
  isBusy,
  problem,
  add,
  remove,
}: {
  readonly question: Question
  readonly label: string
  readonly files: readonly HeldFile[]
  readonly previews: Readonly<Record<string, string>>
  readonly isAdding: boolean
  /** Whether files are on their way, for this question or another. */
  readonly isBusy: boolean
  readonly problem: string | undefined
  readonly add: ((files: readonly File[]) => void) | undefined
  readonly remove: (file: HeldFile) => void
}): ReactNode {
  const { most = mostAsked } = question
  return (
    <div className="at-files" role="group" aria-label={label}>
      <ul>
        {files.map((file) => (
          <li key={file.id} className="ao-row">
            {previews[file.id] === undefined ? (
              <span className="at-thumb" aria-hidden="true">
                {/\.(\w{1,4})$/.exec(file.name)?.[1] ?? <Icon name="file" />}
              </span>
            ) : (
              <img className="at-thumb" src={previews[file.id]} alt="" />
            )}
            <span className="at-cut">{file.name}</span>
            <span className="ao-quiet">{sizeText(file.size)}</span>
            <IconPress icon="close" says={say('Remove {name}', { name: file.name })} onPress={() => remove(file)} />
          </li>
        ))}
      </ul>
      {add === undefined ? (
        <span className="ao-quiet">{say('Files cannot be added here')}</span>
      ) : files.length >= most ? null : (
        <DropFiles
          says={most === 1 ? say('Choose a file') : say('Choose files')}
          accept={accepted[question.takes ?? 'any']}
          many={most > 1}
          off={isBusy}
          onFiles={add}
        />
      )}
      <span className="ao-quiet" role="status">
        {isAdding ? say('Sending…') : wish(question)}
      </span>
      {problem === undefined ? null : (
        <span className="ao-wrong" role="alert">
          {problem}
        </span>
      )}
    </div>
  )
}

export type FindRecords = (field: string, search: string) => Promise<Found | Refusal>
/** How long somebody has to stop typing before it looks. In milliseconds. */
const pause = 250
/** Records found by name. Only the server knows them. */
export function RecordsAnswer({
  field,
  label,
  chosen,
  names,
  find,
  pick,
}: {
  readonly field: FieldOf<'link'>
  readonly label: string
  readonly chosen: readonly string[]
  readonly names: Readonly<Record<string, string>>
  readonly find: FindRecords | undefined
  readonly pick: (ids: readonly string[], name?: { readonly id: string; readonly name: string }) => void
}): ReactNode {
  const [found, setFound] = useState<Found>(),
    [problem, setProblem] = useState<string>(),
    [words, setWords] = useState(''),
    [at, setAt] = useState(0)
  const list = useId(),
    turn = useRef(0),
    timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  if (find === undefined) return <span className="ao-quiet">{say('Records cannot be found here')}</span>
  const look = (text: string, wait: number) => {
    const mine = ++turn.current
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      void find(field.id, text).then((answer) => {
        // Only the last one asked for counts, in whatever order they come.
        if (mine !== turn.current) return
        setAt(0)
        setFound(isRefusal(answer) ? undefined : answer)
        setProblem(isRefusal(answer) ? sayHeard(answer.message) : undefined)
      })
    }, wait)
  }
  const close = () => {
    turn.current++
    clearTimeout(timer.current)
    setFound(undefined)
  }
  const press = (one: Found['records'][number]) => {
    const isIn = chosen.includes(one.id)
    if (isIn) return pick(chosen.filter((id) => id !== one.id))
    pick(field.single === true ? [one.id] : [...chosen, one.id], one)
    if (field.single !== true) return
    setWords('')
    close()
  }
  return (
    <div className="at-picker at-records-answer" role="group" aria-label={label}>
      {chosen.length === 0 ? null : (
        <ul className="at-chosen">
          {chosen.map((id) => {
            const name = names[id] ?? say('A record')
            return (
              <li key={id} className="ao-row">
                <span className="at-cut">{name}</span>
                <IconPress
                  icon="close"
                  says={say('Take out {name}', { name })}
                  onPress={() => pick(chosen.filter((one) => one !== id))}
                />
              </li>
            )
          })}
        </ul>
      )}
      <input
        className="ao-input"
        type="search"
        role="combobox"
        aria-expanded={found !== undefined}
        aria-controls={list}
        aria-activedescendant={found?.records[at] === undefined ? undefined : `${list}-${at}`}
        autoComplete="off"
        maxLength={200}
        aria-label={say('Find in {label}', { label })}
        placeholder={say('Find')}
        value={words}
        onFocus={() => {
          if (found === undefined) look(words, 0)
        }}
        onChange={(event) => {
          setWords(event.currentTarget.value)
          look(event.currentTarget.value, pause)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            // Never sends the form from here.
            const one = found?.records[at]
            if (one !== undefined) press(one)
            else look(words, 0)
          } else if (event.key === 'ArrowDown') setAt(Math.min(at + 1, (found?.records.length ?? 1) - 1))
          else if (event.key === 'ArrowUp') setAt(Math.max(at - 1, 0))
          else if (event.key === 'Escape' && found !== undefined) close()
          else return
          event.preventDefault()
        }}
      />
      {found === undefined ? null : (
        <div
          id={list}
          className="at-picker-list"
          role="listbox"
          aria-label={label}
          aria-multiselectable={field.single !== true}
        >
          {found.records.map((one, index) => (
            <button
              key={one.id}
              id={`${list}-${index}`}
              type="button"
              role="option"
              aria-selected={chosen.includes(one.id)}
              data-at={index === at}
              className="ao-press at-menu-item"
              onClick={() => press(one)}
            >
              <span className="at-cut">{one.name}</span>
              {chosen.includes(one.id) ? <Icon name="check" /> : null}
            </button>
          ))}
        </div>
      )}
      {found === undefined ? null : (
        <p className="ao-quiet" role="status">
          {found.records.length === 0
            ? say('Nothing found')
            : found.more
              ? say('There are more. Type to find them')
              : ''}
        </p>
      )}
      {problem === undefined ? null : (
        <p className="ao-wrong" role="alert">
          {problem}
        </p>
      )}
    </div>
  )
}
