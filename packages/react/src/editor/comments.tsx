import {
  atLeast,
  type Comment,
  commentParts,
  filesIn,
  type HeldFile,
  mostInComment,
  packFile,
  peopleHere,
  type Reaction,
  type Row,
  reactions,
  type Table,
  threadsOf,
} from '@agent-tables/engine'
import { Effect } from 'effect'
import { type ClipboardEvent, type ReactNode, useRef, useState } from 'react'
import { keepFiles, takesFiles } from '../cells/files-input.tsx'
import type { Act } from '../cells/input.tsx'
import { ChooseFiles } from '../controls/choose-files.tsx'
import { PopupPress } from '../controls/popup.tsx'
import { Press } from '../controls/press.tsx'
import type { BaseHost, BaseView } from '../host.ts'
import { program, useProgram } from '../program.ts'
import { tried } from '../resource.ts'
import { say, sayCount, sayWhen } from '../words/say.ts'
import { CommentFiles } from './comment-files.tsx'
import { isReady, keptText, type Named, offeredIn, startWith, update } from './writing-state.ts'

const signs: Readonly<Record<Reaction['with'], { readonly sign: string; readonly name: () => string }>> = {
  yes: { sign: '👍', name: () => say('Yes') },
  love: { sign: '❤️', name: () => say('Love it') },
  party: { sign: '🎉', name: () => say('Hooray') },
  laugh: { sign: '😄', name: () => say('Funny') },
  looking: { sign: '👀', name: () => say('Looking') },
  done: { sign: '✅', name: () => say('Done') },
}

export function Comments({
  host,
  act,
  view: { base, role, me },
  table,
  row,
}: {
  readonly host: BaseHost
  readonly act: Act
  readonly view: BaseView
  readonly table: Table
  readonly row: Row
}): ReactNode {
  const people = peopleHere(base)
  const [answering, answer] = useState<string>(),
    [writing, write] = useState<string>()
  const mayComment = atLeast(role, 'commenter'),
    threads = threadsOf(base, table.id, row.id)
  if (threads.length === 0 && !mayComment) return null
  // Those who have left keep the name they wrote under.
  const nameOf = (person: string) =>
    base.people?.[person]?.name ?? Object.values(base.comments).find(({ by }) => by === person)?.byName
  const add = (text: string, files: readonly HeldFile[], replyTo?: string) =>
    act(
      [
        {
          edit: 'addComment',
          table: table.id,
          record: row.id,
          text,
          ...(files.length === 0 ? {} : { files: files.map(packFile) }),
          ...(replyTo === undefined ? {} : { replyTo }),
        },
      ],
      replyTo === undefined ? 'Comment' : 'Answer a comment',
    )
  const react = (comment: Comment, word: Reaction['with']) =>
    act(
      [
        {
          edit: 'reactToComment',
          comment: comment.id,
          with: word,
          on: comment.reactions?.[`${word}_${me.id}`] === undefined,
        },
      ],
      'React to a comment',
    )
  return (
    <section className="ao-panel-part" aria-label={say('Comments')}>
      <h3 className="ao-panel-title">{say('Comments')}</h3>
      {threads.map(({ id, done, comments }) => (
        <div key={id} className="ao-thread" data-open={done ? 'no' : 'yes'}>
          {comments.map((comment) =>
            writing === comment.id ? (
              <Writing
                key={comment.id}
                host={host}
                says={say('Change your comment')}
                doneSays={say('Save')}
                people={people}
                start={comment.text}
                startFiles={filesIn(comment.files)}
                close={() => write(undefined)}
                send={(text, files) => {
                  const next = files.map(packFile),
                    isSame = JSON.stringify(next) === JSON.stringify(comment.files ?? [])
                  return (
                    (text === comment.text && isSame) ||
                    act([{ edit: 'changeComment', comment: comment.id, text, files: next }], 'Change a comment')
                  )
                }}
              />
            ) : (
              <article
                key={comment.id}
                className="at-comment"
                aria-label={say('Comment by {name}', { name: comment.byName })}
              >
                <div className="ao-row">
                  <b>{comment.byName}</b>
                  <span className="ao-quiet">
                    {comment.edited === undefined ? '' : `${say('Edited')} · `}
                    {sayWhen(comment.at, { dateStyle: 'medium' })}
                  </span>
                </div>
                {comment.text === '' ? null : (
                  <p>
                    {commentParts(comment.text, nameOf).map(({ text, person }, at) =>
                      person === undefined ? (
                        text
                      ) : (
                        // The parts of a text have no names of their own.
                        <b key={`${at} ${person}`} className="at-mention" data-me={person === me.id}>
                          {text}
                        </b>
                      ),
                    )}
                  </p>
                )}
                <CommentFiles files={filesIn(comment.files)} />
                <div className="at-comment-tools">
                  <Reactions
                    comment={comment}
                    me={me.id}
                    mayReact={mayComment}
                    react={(word) => react(comment, word)}
                  />
                  {!mayComment || comment.by !== me.id ? null : (
                    <Press says={say('Edit')} onPress={() => write(comment.id)} />
                  )}
                  {!mayComment || (comment.by !== me.id && role !== 'owner') ? null : (
                    <Press
                      says={say('Delete')}
                      onPress={() => act([{ edit: 'deleteComment', comment: comment.id }], 'Delete a comment')}
                    />
                  )}
                </div>
              </article>
            ),
          )}
          {!mayComment ? null : answering === id ? (
            <Writing
              host={host}
              says={say('Write an answer')}
              doneSays={say('Answer')}
              people={people}
              close={() => answer(undefined)}
              send={(text, files) => add(text, files, comments[0]?.id)}
            />
          ) : (
            <div className="ao-row">
              <Press says={say('Answer')} onPress={() => answer(id)} />
              <Press
                says={done ? say('Open again') : say('Done')}
                onPress={() =>
                  act(
                    [
                      {
                        edit: 'setCommentDone',
                        comment: (comments.find((one) => one.id === id) ?? comments[0])?.id ?? id,
                        done: !done,
                      },
                    ],
                    done ? 'Open a comment' : 'Finish a comment',
                  )
                }
              />
            </div>
          )}
        </div>
      ))}
      {!mayComment ? null : (
        <Writing host={host} says={say('Write a comment')} doneSays={say('Comment')} people={people} send={add} />
      )}
    </section>
  )
}
function Reactions({
  comment: { reactions: given = {} },
  me,
  mayReact,
  react,
}: {
  readonly comment: Comment
  readonly me: string
  readonly mayReact: boolean
  readonly react: (word: Reaction['with']) => void
}): ReactNode {
  const all = Object.values(given)
  if (all.length === 0 && !mayReact) return null
  return (
    <span className="at-chips">
      {reactions.map((word) => {
        const by = all.filter((one) => one.with === word),
          names = by.map(({ byName }) => byName).join(', ')
        return by.length === 0 ? null : (
          <button
            key={word}
            type="button"
            className="at-chip at-reaction"
            title={names}
            aria-label={`${signs[word].name()}: ${names}`}
            aria-pressed={by.some((one) => one.by === me)}
            disabled={!mayReact}
            onClick={() => react(word)}
          >
            {signs[word].sign} {by.length}
          </button>
        )
      })}
      {!mayReact ? null : (
        <PopupPress icon="plus" says={say('React')} shown={false}>
          {(close) => (
            <div className="at-chips">
              {reactions.map((word) => (
                <button
                  key={word}
                  type="button"
                  className="ao-press"
                  title={signs[word].name()}
                  aria-label={signs[word].name()}
                  onClick={() => {
                    close()
                    react(word)
                  }}
                >
                  {signs[word].sign}
                </button>
              ))}
            </div>
          )}
        </PopupPress>
      )}
    </span>
  )
}
const mentioned = /(^|\s)@([^\s@]*)$/
/** A box for a comment. Typing @ offers the people to mention. Files can be picked, dropped or pasted. */
function Writing({
  host,
  says,
  doneSays,
  people,
  start = '',
  startFiles = [],
  send,
  close,
}: {
  readonly host: BaseHost
  readonly says: string
  readonly doneSays: string
  readonly people: readonly Named[]
  readonly start?: string
  readonly startFiles?: readonly HeldFile[]
  /** Gives false when the comment could not be sent, and it stays in the box then. */
  readonly send: (text: string, files: readonly HeldFile[]) => boolean
  readonly close?: () => void
}): ReactNode {
  const box = useRef<HTMLTextAreaElement>(null)
  const [model, tell] = useProgram(() =>
      program(startWith(start, startFiles, people), update, (command, tell) => {
        switch (command.do) {
          case 'add files': {
            const count = command.files.length,
              told = (files: readonly HeldFile[]) => tell({ is: 'files added', count, files })
            return Effect.match(
              tried(() => keepFiles(host, command.files)),
              { onSuccess: told, onFailure: () => told([]) },
            )
          }
          case 'say':
            return Effect.sync(() => host.say(command.text))
        }
      }),
    ),
    { text, files, adding, word, at } = model,
    found = offeredIn(model, people)
  const look = () => {
    const area = box.current
    if (area === null) return
    tell({ is: 'look for', word: mentioned.exec(area.value.slice(0, area.selectionStart))?.[2] })
  }
  const pick = (person: Named) => {
    const area = box.current
    if (area === null || word === undefined) return
    area.setRangeText(`@${person.name} `, area.selectionStart - word.length - 1, area.selectionStart, 'end')
    tell({ is: 'mention', person, text: area.value })
    area.focus()
  }
  const take =
    host.files === undefined ? undefined : (chosen: readonly File[]) => tell({ is: 'add files', files: chosen })
  const paste = (event: ClipboardEvent) => {
    const { files: pasted, types } = event.clipboardData
    // Text from a spreadsheet brings a picture of itself along.
    if (take === undefined || pasted.length === 0 || types.includes('text/plain')) return
    event.preventDefault()
    event.stopPropagation()
    take([...pasted])
  }
  const done = () => {
    if (!isReady(model) || !send(keptText(model, people), files)) return
    tell({ is: 'sent' })
    close?.()
  }
  return (
    <div className="ao-writing" {...takesFiles(take)} onPaste={paste}>
      <textarea
        ref={box}
        className="ao-input"
        rows={2}
        // Opened by a press, so this is where the person goes on.
        autoFocus={close !== undefined}
        aria-label={says}
        placeholder={says}
        value={text}
        onChange={(event) => {
          tell({ is: 'type', text: event.currentTarget.value })
          look()
        }}
        onSelect={look}
        onKeyDown={(event) => {
          const person = found[at]
          if (person !== undefined && !event.metaKey && !event.ctrlKey) {
            if (event.key === 'ArrowDown') tell({ is: 'go to', at: Math.min(at + 1, found.length - 1) })
            else if (event.key === 'ArrowUp') tell({ is: 'go to', at: Math.max(at - 1, 0) })
            else if (event.key === 'Enter' || event.key === 'Tab') pick(person)
            else if (event.key === 'Escape') tell({ is: 'look for', word: undefined })
            else return
          } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) done()
          else if (event.key === 'Escape' && close !== undefined) close()
          else return
          event.preventDefault()
          event.stopPropagation()
        }}
      />
      {found.length === 0 ? null : (
        <div className="at-menu at-people" role="listbox" aria-label={say('People to mention')}>
          {found.map((person, index) => (
            <button
              key={person.id}
              type="button"
              role="option"
              aria-selected={index === at}
              data-at={index === at}
              className="ao-press at-menu-item"
              onClick={() => pick(person)}
            >
              @{person.name}
            </button>
          ))}
        </div>
      )}
      <CommentFiles files={files} remove={(file) => tell({ is: 'remove file', file })} />
      <div className="ao-panel-buttons">
        <span className="ao-quiet" role="status">
          {adding === 0 ? '' : sayCount(adding, 'Adding a file…', 'Adding {count} files…')}
        </span>
        {take === undefined ? null : (
          <ChooseFiles says={say('Add files')} accept="" many off={files.length >= mostInComment} onFiles={take} />
        )}
        {close === undefined ? null : <Press says={say('Cancel')} onPress={close} />}
        <Press says={doneSays} look="main" off={!isReady(model)} onPress={done} />
      </div>
    </div>
  )
}
