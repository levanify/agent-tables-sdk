import { createHmac, timingSafeEqual } from 'node:crypto'
import {
  type Answers,
  areOffered,
  asked,
  type Found,
  filesIn,
  find,
  findOffered,
  type HeldFile,
  isAsked,
  isPicture,
  isRefusal,
  isSection,
  type OpenForm,
  type Refusal,
  refuse,
  sizeText,
} from '@agent-tables/engine'
import { z } from 'zod'
import type { Automation } from './automation.ts'
import type { Bases } from './bases.ts'
import type { Clock } from './clock.ts'
import type { Files } from './files.ts'
import { Limits } from './limits.ts'
import type { Actor } from './people.ts'
import type { Store } from './store.ts'
import { mayNotPublish } from './strangers.ts'
import { hashPassword, passwordMatches, printOf } from './tokens.ts'

const minute = 60_000,
  hour = 60 * minute
/** How long the right password lasts. */
const passLasts = 2 * hour
/** In a quarter of an hour. The one for the form is for guesses that come from many places. */
const tries = { visitor: 10, form: 200 }
/** In an hour. */
const uploads = { visitor: 60, form: 600 }
/** In a minute. */
const searches = { visitor: 120, form: 600 }
/** Uploads that are on their way at the same time, because each is held in memory until it is here. */
const atOnce = { visitor: 4, all: 20 }
/** In bytes. */
const mostInFile = 10_000_000,
  mostInAnswer = 50_000_000,
  mostInHour = 1.5 * mostInAnswer

export const formPassword = z
  .string()
  .min(6, 'Use a password of at least 6 characters')
  .max(200)
  .nullable()
  .describe('Null takes it away')
/** A form at its address, as somebody without an account reaches it. */
export interface Door {
  readonly base: string
  readonly form: string
  /** What the right password gave. Empty if the form has none, or nobody has typed it yet. */
  readonly pass: string
}

/** What people without an account do with a form: open it, with a password if it has one, and add files to an answer. */
export class Forms {
  readonly #store: Store
  readonly #bases: Bases
  readonly #files: Files
  readonly #automation: Automation
  readonly #clock: Clock
  readonly #tries: { readonly visitor: Limits; readonly form: Limits }
  readonly #uploads: { readonly visitor: Limits; readonly form: Limits }
  /** In bytes. */
  readonly #sent: Limits
  readonly #searches: { readonly visitor: Limits; readonly form: Limits }
  readonly #sending = new Map<string, number>()
  #callOff = (): void => undefined
  /** In bytes. */
  readonly mostInFile: number
  constructor(store: Store, bases: Bases, files: Files, automation: Automation, clock: Clock) {
    this.#store = store
    this.#bases = bases
    this.#files = files
    this.#automation = automation
    this.#clock = clock
    // Kept apart, so that many visitors cannot push out what is counted for a form.
    const both = (lasts: number) => ({ visitor: new Limits(clock, lasts), form: new Limits(clock, lasts) })
    this.#tries = both(15 * minute)
    this.#uploads = both(hour)
    this.#sent = new Limits(clock, hour)
    this.#searches = both(minute)
    this.mostInFile = Math.min(mostInFile, files.limits.file)
    this.#tidy()
  }
  close(): void {
    this.#callOff()
  }
  /** Files that nobody sent go after a day, also when nobody adds another one. */
  #tidy(): void {
    this.#callOff = this.#clock.after(hour, () => {
      try {
        this.#files.forgetUnused()
      } catch (error) {
        console.error('Files that were not used could not be deleted:', error)
      }
      this.#tidy()
    })
  }

  open({ base, form, pass }: Door): OpenForm | Refusal {
    const open = this.#automation.form(base, form)
    if (isRefusal(open)) return open
    const hash = this.#hashOf(base, form)
    return hash === undefined || this.#passes(base, form, hash, pass)
      ? open
      : refuse('needs_password', 'This form needs a password')
  }

  #hashOf(base: string, form: string): string | undefined {
    const row = this.#store.one('SELECT hash FROM form_passwords WHERE base = ? AND form = ?', base, form)
    return row === undefined ? undefined : String(row.hash)
  }
  /** Signed with the hash of the password, so a new password ends the passes of the one before. */
  #passFor(base: string, form: string, hash: string, until: number): string {
    return `${until}.${createHmac('sha256', hash).update(`${base}/${form}/${until}`).digest('hex')}`
  }
  #passes(base: string, form: string, hash: string, pass: string): boolean {
    const until = Number(/^\d{1,15}(?=\.)/.exec(pass)?.[0] ?? 0),
      wanted = this.#passFor(base, form, hash, until)
    return timingSafeEqual(Buffer.from(printOf(pass)), Buffer.from(printOf(wanted))) && until > this.#clock.now()
  }
  /** Gives a pass for the right password. */
  async unlock(base: string, form: string, password: string, visitor: string): Promise<{ pass: string } | Refusal> {
    const open = this.#automation.form(base, form),
      hash = this.#hashOf(base, form)
    if (isRefusal(open)) return open
    if (hash === undefined) return { pass: '' }
    const place = `${base}/${form}`,
      own = `${place} ${visitor}`
    // Counted before the password is checked, so that tries sent at the same time all count.
    if (!this.#tries.visitor.take(own, tries.visitor) || !this.#tries.form.take(place, tries.form))
      return refuse('too_many', 'Too many tries. Wait 15 minutes and try again')
    if (!(await passwordMatches(password, hash))) return refuse('not_allowed', 'This password is wrong')
    this.#tries.visitor.giveBack(own)
    this.#tries.form.giveBack(place)
    return { pass: this.#passFor(base, form, hash, this.#clock.now() + passLasts) }
  }
  /** Only its hash is kept, beside the base: a base goes to the browser of everybody who has it. */
  async setPassword(actor: Actor, base: string, key: string, password: string | null) {
    const open = this.#bases.open(actor, base, 'editor')
    if (isRefusal(open)) return open
    if (open.limited)
      return refuse('not_allowed', 'Not all of this base is open to you, so you cannot set up its forms. Ask an owner')
    const form = find('form', open.base.forms, key)
    if (isRefusal(form)) return form
    // Whoever knows the new one could tell it to anybody, so it opens the form as much as no password does.
    if (!actor.mayPublish && this.#hashOf(base, form.id) !== undefined) return mayNotPublish()
    if (password === null) this.#store.run('DELETE FROM form_passwords WHERE base = ? AND form = ?', base, form.id)
    else
      this.#store.run(
        'INSERT OR REPLACE INTO form_passwords VALUES (?, ?, ?, ?)',
        base,
        form.id,
        await hashPassword(password),
        new Date(this.#clock.now()).toISOString(),
      )
    return { form: form.id, hasPassword: password !== null }
  }
  /** The forms that this person sees and that have a password, and since when. */
  passwords(actor: Actor, base: string): readonly { readonly form: string; readonly changed: string }[] | Refusal {
    const open = this.#bases.open(actor, base)
    if (isRefusal(open)) return open
    return this.#store
      .all('SELECT form, changed FROM form_passwords WHERE base = ?', base)
      .map(({ form, changed }) => ({ form: String(form), changed: String(changed) }))
      .filter(({ form }) => open.base.forms[form] !== undefined)
  }

  /** The records that a link question offers, by name. */
  search(door: Door, field: string, words: string, visitor: string): Found | Refusal {
    const open = this.open(door),
      held = this.#bases.wholeOpen(door.base),
      form = held?.base.forms[door.form]
    if (isRefusal(open)) return open
    if (held === undefined || form === undefined) return refuse('not_there', 'This form is closed')
    const place = `${door.base}/${door.form}`
    return this.#searches.visitor.take(visitor, searches.visitor) && this.#searches.form.take(place, searches.form)
      ? findOffered(held.base, form, field, words)
      : refuse('too_many', 'That was a lot of searching. Try again in a minute')
  }

  #fileQuestion({ form, table }: OpenForm, id: string) {
    const field = table.fields[id],
      question = form.questions.find((item) => !isSection(item) && item.field === id)
    return field?.kind === 'files' && question !== undefined && !isSection(question) && isAsked(field, question)
      ? question
      : undefined
  }
  /** Files from forms may take half of what a base has room for, and a quarter of that before they are sent. */
  #room(base: string, size: number): Refusal | undefined {
    const row = this.#store.one(
        `SELECT total(f.size) AS held, total(CASE WHEN f.used = 0 THEN f.size END) AS waiting
         FROM form_files g JOIN files f ON f.base = g.base AND f.id = g.file WHERE g.base = ?`,
        base,
      ),
      most = this.#files.limits.base / 2
    return Number(row?.held ?? 0) + size > most || Number(row?.waiting ?? 0) + size > most / 4
      ? refuse('too_large', 'This form has no room for more files right now. Try again later, or send it without')
      : undefined
  }
  /**
   * Whether a file may come in, asked before any of it is read. `size` is what the sender says, if anything.
   * Gives a function to call when it is here or has failed.
   */
  startUpload(door: Door, field: string, size: number | undefined, visitor: string): (() => void) | Refusal {
    const open = this.open(door)
    if (isRefusal(open)) return open
    if (this.#fileQuestion(open, field) === undefined)
      return refuse('not_there', 'This form does not ask for a file there')
    if (size !== undefined && size > this.mostInFile)
      return refuse('too_large', `A file takes at most ${sizeText(this.mostInFile)}`)
    const full = this.#room(door.base, size ?? this.mostInFile)
    if (full !== undefined) return full
    const own = this.#sending.get(visitor) ?? 0,
      all = [...this.#sending.values()].reduce((sum, count) => sum + count, 0)
    if (own >= atOnce.visitor || all >= atOnce.all)
      return refuse('too_many', 'Many files are on their way. Try again in a moment')
    const place = `${door.base}/${door.form}`
    if (
      !this.#uploads.visitor.take(visitor, uploads.visitor) ||
      !this.#sent.take(visitor, mostInHour, size ?? this.mostInFile) ||
      !this.#uploads.form.take(place, uploads.form)
    )
      return refuse('too_many', 'That is a lot of files. Try again in an hour')
    this.#sending.set(visitor, own + 1)
    return () => {
      const left = (this.#sending.get(visitor) ?? 1) - 1
      if (left === 0) this.#sending.delete(visitor)
      else this.#sending.set(visitor, left)
    }
  }
  /** Keeps a file for an answer to this form. Nobody can read it back without access to the base. */
  addFile(door: Door, field: string, name: string, content: Uint8Array): HeldFile | Refusal {
    const open = this.open(door)
    if (isRefusal(open)) return open
    const question = this.#fileQuestion(open, field)
    if (question === undefined) return refuse('not_there', 'This form does not ask for a file there')
    if (content.length > this.mostInFile)
      return refuse('too_large', `A file takes at most ${sizeText(this.mostInFile)}`)
    return this.#store.together(() => {
      const full = this.#room(door.base, content.length)
      if (full !== undefined) return full
      const about = this.#files.about(name, content),
        isPdf = about.type === 'application/pdf' && Buffer.from(content.subarray(0, 1024)).includes('%PDF-')
      if (question.takes === 'pictures' && !isPicture(about))
        return refuse(
          'invalid',
          `${about.name} is not a picture that can be shown. Send a PNG, JPEG, GIF, WebP or AVIF`,
        )
      if (question.takes === 'pdf' && !isPdf) return refuse('invalid', `${about.name} is not a PDF`)
      const file = this.#files.add(door.base, `form ${door.form}`, name, content)
      if (!isRefusal(file))
        this.#store.run('INSERT INTO form_files VALUES (?, ?, ?, ?)', door.base, file.id, door.form, field)
      return file
    })
  }

  submit(door: Door, answers: Answers): Refusal | undefined {
    const open = this.open(door)
    if (isRefusal(open)) return open
    const { values, wrong } = asked(open, answers)
    if (Object.keys(wrong).length === 0) {
      const no = this.#strange(door, open, values)
      if (no !== undefined) return no
    }
    return this.#automation.submit(door.base, door.form, answers)
  }
  /** Refuses files that were not sent through this question, or were used before, and records that it does not offer. */
  #strange(door: Door, { table }: OpenForm, values: ReturnType<typeof asked>['values']): Refusal | undefined {
    const held = this.#bases.wholeOpen(door.base),
      form = held?.base.forms[door.form]
    let size = 0
    for (const [id, value] of Object.entries(values)) {
      const field = table.fields[id]
      if (field?.kind === 'link' && Array.isArray(value))
        if (held === undefined || form === undefined || !areOffered(held.base, form, id, value))
          return refuse('invalid', `${field.name}: Something you chose is no longer on the list. Choose again`)
      if (field?.kind !== 'files') continue
      for (const file of filesIn(value)) {
        size += file.size
        const own = this.#store.one(
          `SELECT 1 FROM form_files g JOIN files f ON f.base = g.base AND f.id = g.file
           WHERE g.base = ? AND g.file = ? AND g.form = ? AND g.field = ? AND f.used = 0`,
          door.base,
          file.id,
          door.form,
          id,
        )
        if (own === undefined) return refuse('invalid', `${file.name} is no longer here. Take it out and add it again`)
      }
    }
    return size > mostInAnswer
      ? refuse('too_large', `The files of one answer take at most ${sizeText(mostInAnswer)}`)
      : undefined
  }
}
