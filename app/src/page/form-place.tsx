import {
  type HeldFile,
  heightKind,
  heldFile,
  type OpenForm,
  type Refusal,
  refuse,
  sizeText,
} from '@agent-tables/engine'
import { FormPage, say } from '@agent-tables/react'
import { NotDone } from '@agent-tables/react/send'
import { Schema } from 'effect'
import { type ReactNode, useState } from 'react'
import { Form, useAction, Wrong } from './parts.tsx'
import { messageOf } from './resource.ts'
import { ask, nothing, openForm } from './server.ts'

export interface FormAt {
  /** Where the server has the form. */
  readonly address: string
  /** Answers to start with, from the address of the page. */
  readonly given: string
}
/** A form as it was opened. Undefined if it needs a password first. */
export interface OpenAt extends FormAt {
  readonly opened: Opened | undefined
}
interface Opened {
  readonly open: OpenForm
  readonly mostInFile: number
}
/** The form that an address of this page shows, if it is one. */
export function formAt({ pathname, search, hash }: Pick<Location, 'pathname' | 'search' | 'hash'>): FormAt | undefined {
  // Other sites may frame everything under /form/, so nothing but a form is ever shown there, whatever the rest says.
  if (pathname.startsWith('/form/')) {
    const [base, form] = pathname.slice('/form/'.length).split('/')
    return { address: `/api/forms/${base}/${form}`, given: search.slice(1) }
  }
  // Answers to start with can stand at the end of the address, or where other sites put them.
  const [, base, form, given = ''] = /^#form\/([^/]+)\/([^/?]+)(?:\?(.*))?$/.exec(hash) ?? []
  return form === undefined
    ? undefined
    : { address: `/api/forms/${base}/${form}`, given: `${search.slice(1)}&${given}` }
}
const needsPassword = (error: unknown): boolean => error instanceof NotDone && error.status === 401
const passing = (pass: string): Record<string, string> => (pass === '' ? {} : { 'X-Form-Pass': pass })
async function read(address: string, pass: string): Promise<Opened> {
  const { mostInFile, ...open } = await ask('GET', address, openForm, undefined, passing(pass))
  return { open: open as OpenForm, mostInFile }
}
export async function lookAt(at: FormAt): Promise<OpenAt> {
  try {
    return { ...at, opened: await read(at.address, '') }
  } catch (error) {
    if (needsPassword(error)) return { ...at, opened: undefined }
    throw error
  }
}

const keptFile = Schema.Struct({ file: heldFile })
const found = Schema.Struct({
  records: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  more: Schema.Boolean,
})
const isFramed = globalThis.self !== globalThis.top

/** Tells the page around a frame how high it has to be. The height says nothing about what is in the form. */
function tellHeight(place: HTMLElement | null) {
  if (place === null || !isFramed) return undefined
  const watcher = new ResizeObserver(() =>
    parent.postMessage({ kind: heightKind, height: Math.ceil(place.getBoundingClientRect().height) }, '*'),
  )
  watcher.observe(place)
  return () => watcher.disconnect()
}

/** A form for people without an account, on a page of its own or in a frame on another site. */
export function FormPlace({ address, given, opened: start }: OpenAt): ReactNode {
  const [opened, setOpened] = useState(start),
    [pass, setPass] = useState(''),
    [isLocked, setLocked] = useState(start === undefined)
  /** A pass lasts only so long. When it has ended, the password is asked again and the answers stay. */
  const failed = (error: unknown): string => {
    if (!needsPassword(error)) return messageOf(error)
    setLocked(true)
    return say('Type the password again, and then go on')
  }
  const unlock = async (password: string) => {
    const got = await ask('POST', `${address}/pass`, Schema.Struct({ pass: Schema.String }), { password })
    const next = await read(address, got.pass)
    setPass(got.pass)
    setOpened((now) => now ?? next)
    setLocked(false)
  }
  const addFile = async (field: string, file: File): Promise<HeldFile | Refusal> => {
    const most = opened?.mostInFile ?? 0
    // A browser that sends too much gets cut off, and could not say why.
    if (file.size > most)
      return refuse('too_large', say('{name} is larger than {size}', { name: file.name, size: sizeText(most) }))
    try {
      const headers = {
        ...passing(pass),
        'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name.toWellFormed()),
      }
      return (await ask('POST', `${address}/files/${field}`, keptFile, file, headers)).file
    } catch (error) {
      return refuse('invalid', failed(error))
    }
  }
  return (
    <main className={isFramed ? 'aw-framed' : undefined} ref={tellHeight}>
      {isLocked ? <PasswordFirst isAgain={opened !== undefined} unlock={unlock} /> : null}
      {opened === undefined ? null : (
        <FormPage
          open={opened.open}
          address={given}
          // Another site cannot be opened inside the frame of this one.
          {...(isFramed ? {} : { go: (next: string) => location.assign(next) })}
          send={(answers) => ask('POST', address, nothing, { answers }, passing(pass)).then(() => undefined, failed)}
          addFile={addFile}
          findRecords={(field, search) =>
            ask('POST', `${address}/records`, found, { field, search }, passing(pass)).catch((error: unknown) =>
              refuse('invalid', failed(error)),
            )
          }
          keepAs={`agent-tables ${address}`}
        />
      )}
    </main>
  )
}
function PasswordFirst({
  isAgain,
  unlock,
}: {
  readonly isAgain: boolean
  readonly unlock: (password: string) => Promise<void>
}): ReactNode {
  const { busy, error, run } = useAction()
  return (
    <div className="ao at-form">
      <h1>{isAgain ? say('The password is needed again') : say('This form needs a password')}</h1>
      {isAgain ? <p>{say('Your answers are still here.')}</p> : null}
      <Form onSend={(fields) => void run(() => unlock(String(fields.get('password'))))}>
        <label className="ao-field">
          {say('Password')}
          <input
            className="ao-input"
            type="password"
            name="password"
            autoComplete="off"
            maxLength={200}
            required
            ref={isAgain || !isFramed ? startHere : undefined}
          />
        </label>
        <Wrong error={error} />
        <div>
          <button type="submit" className="ao-press" data-look="main" disabled={busy}>
            {say('Go on')}
          </button>
        </div>
      </Form>
    </div>
  )
}
// A frame does not take the keyboard away from the page around it.
const startHere = (input: HTMLInputElement | null): void => input?.focus()
