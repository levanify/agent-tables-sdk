import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Sql } from '@agent-kit/database'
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
import { Schema } from 'effect'
import type { Automation } from './automation.ts'
import type { Bases } from './bases.ts'
import type { Clock } from './clock.ts'
import type { Files } from './files.ts'
import type { Going } from './going.ts'
import { Limits } from './limits.ts'
import { hashPassword, passwordMatches } from './passwords.ts'
import type { Actor } from './people.ts'
import { printOf } from './rules/tokens.ts'
import type { Database } from './store.ts'
import { mayNotPublish } from './strangers.ts'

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

export const formPassword = Schema.NullOr(
  Schema.String.check(
    Schema.isMinCodePoints(6, { message: 'Use a password of at least 6 characters' }),
    Schema.isMaxCodePoints(200),
  ),
).annotate({ description: 'Null takes it away' })
/** A form at its address, as somebody without an account reaches it. */
export interface Door {
  readonly base: string
  readonly form: string
  /** What the right password gave. Empty if the form has none, or nobody has typed it yet. */
  readonly pass: string
}

/** What people without an account do with a form: open it, with a password if it has one, and add files to an answer. */
export class Forms {
  readonly #db: Database
  readonly #bases: Bases
  readonly #files: Files
  readonly #automation: Automation
  readonly #clock: Clock
  readonly #going: Going
  readonly #tries: { readonly visitor: Limits; readonly form: Limits }
  readonly #uploads: { readonly visitor: Limits; readonly form: Limits }
  /** In bytes. */
  readonly #sent: Limits
  readonly #searches: { readonly visitor: Limits; readonly form: Limits }
  readonly #sending = new Map<string, number>()
  #callOff = (): void => undefined
  /** In bytes. */
  readonly mostInFile: number
  constructor(db: Database, bases: Bases, files: Files, automation: Automation, clock: Clock, going: Going) {
    this.#db = db
    this.#bases = bases
    this.#files = files
    this.#automation = automation
    this.#clock = clock
    this.#going = going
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
    this.#callOff = this.#clock.after(hour, async () => {
      this.#tidy()
      await this.#going.watch(this.#files.tidy())
    })
  }

  async open({ base, form, pass }: Door): Promise<OpenForm | Refusal> {
    const open = await this.#automation.form(base, form)
    if (isRefusal(open)) return open
    const hash = await this.#hashOf(this.#db, base, form)
    return hash === undefined || this.#passes(base, form, hash, pass)
      ? open
      : refuse('needs_password', 'This form needs a password')
  }

  async #hashOf(sql: Sql, base: string, form: string): Promise<string | undefined> {
    const row = await sql.one('SELECT hash FROM form_passwords WHERE base = $1 AND form = $2', [base, form])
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
    const open = await this.#automation.form(base, form),
      hash = await this.#hashOf(this.#db, base, form)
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
    const hash = password === null ? null : await hashPassword(password)
    return this.#bases.alone(base, async ({ sql }) => {
      const open = await this.#bases.open(actor, base, 'editor', sql)
      if (isRefusal(open)) return open
      if (open.limited)
        return refuse(
          'not_allowed',
          'Not all of this base is open to you, so you cannot set up its forms. Ask an owner',
        )
      const form = find('form', open.base.forms, key)
      if (isRefusal(form)) return form
      // Whoever knows the new one could tell it to anybody, so it opens the form as much as no password does.
      if (!actor.mayPublish && (await this.#hashOf(sql, base, form.id)) !== undefined) return mayNotPublish()
      if (hash === null) await sql.run('DELETE FROM form_passwords WHERE base = $1 AND form = $2', [base, form.id])
      else
        await sql.run(
          `INSERT INTO form_passwords VALUES ($1, $2, $3, $4)
           ON CONFLICT (base, form) DO UPDATE SET hash = excluded.hash, changed = excluded.changed`,
          [base, form.id, hash, new Date(this.#clock.now()).toISOString()],
        )
      return { form: form.id, hasPassword: hash !== null }
    })
  }
  /** The forms that this person sees and that have a password, and since when. */
  async passwords(
    actor: Actor,
    base: string,
  ): Promise<readonly { readonly form: string; readonly changed: string }[] | Refusal> {
    const open = await this.#bases.open(actor, base)
    if (isRefusal(open)) return open
    const rows = await this.#db.all('SELECT form, changed FROM form_passwords WHERE base = $1 ORDER BY form', [base])
    return rows
      .map(({ form, changed }) => ({ form: String(form), changed: String(changed) }))
      .filter(({ form }) => open.base.forms[form] !== undefined)
  }

  /** The records that a link question offers, by name. */
  async search(door: Door, field: string, words: string, visitor: string): Promise<Found | Refusal> {
    const open = await this.open(door),
      held = await this.#bases.wholeOpen(door.base),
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
  async #room(sql: Sql, base: string, size: number): Promise<Refusal | undefined> {
    const row = await sql.one(
        `SELECT sum(f.size) AS held, sum(f.size) FILTER (WHERE NOT f.used) AS waiting
         FROM form_files g JOIN base_files f ON f.base = g.base AND f.id = g.file WHERE g.base = $1`,
        [base],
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
  async startUpload(
    door: Door,
    field: string,
    size: number | undefined,
    visitor: string,
  ): Promise<(() => void) | Refusal> {
    const open = await this.open(door)
    if (isRefusal(open)) return open
    if (this.#fileQuestion(open, field) === undefined)
      return refuse('not_there', 'This form does not ask for a file there')
    if (size !== undefined && size > this.mostInFile)
      return refuse('too_large', `A file takes at most ${sizeText(this.mostInFile)}`)
    const full = await this.#room(this.#db, door.base, size ?? this.mostInFile)
    if (full !== undefined) return full
    // From here on nothing waits, so that uploads that start at the same time all count.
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
  async addFile(door: Door, field: string, name: string, content: Uint8Array): Promise<HeldFile | Refusal> {
    const open = await this.open(door)
    if (isRefusal(open)) return open
    const question = this.#fileQuestion(open, field)
    if (question === undefined) return refuse('not_there', 'This form does not ask for a file there')
    if (content.length > this.mostInFile)
      return refuse('too_large', `A file takes at most ${sizeText(this.mostInFile)}`)
    const about = this.#files.about(name, content),
      isPdf = about.type === 'application/pdf' && Buffer.from(content.subarray(0, 1024)).includes('%PDF-')
    if (question.takes === 'pictures' && !isPicture(about))
      return refuse('invalid', `${about.name} is not a picture that can be shown. Send a PNG, JPEG, GIF, WebP or AVIF`)
    if (question.takes === 'pdf' && !isPdf) return refuse('invalid', `${about.name} is not a PDF`)
    return this.#files.add(door.base, `form ${door.form}`, name, content, {
      refuses: (sql) => this.#room(sql, door.base, content.length),
      note: (sql, file) =>
        sql.run('INSERT INTO form_files VALUES ($1, $2, $3, $4)', [door.base, file, door.form, field]),
    })
  }

  async submit(door: Door, answers: Answers): Promise<Refusal | undefined> {
    const open = await this.open(door)
    if (isRefusal(open)) return open
    // Asked once more with the answer, because a file can be used once.
    const refuses = async (sql: Sql, open: OpenForm) => {
      const { values, wrong } = asked(open, answers)
      return Object.keys(wrong).length === 0 ? this.#strange(sql, door, open, values) : undefined
    }
    return (await refuses(this.#db, open)) ?? this.#automation.submit(door.base, door.form, answers, refuses)
  }
  /** Refuses files that were not sent through this question, or were used before, and records that it does not offer. */
  async #strange(
    sql: Sql,
    door: Door,
    { table }: OpenForm,
    values: ReturnType<typeof asked>['values'],
  ): Promise<Refusal | undefined> {
    const held = await this.#bases.wholeOpen(door.base, sql),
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
        const own = await sql.one(
          `SELECT 1 FROM form_files g JOIN base_files f ON f.base = g.base AND f.id = g.file
           WHERE g.base = $1 AND g.file = $2 AND g.form = $3 AND g.field = $4 AND NOT f.used`,
          [door.base, file.id, door.form, id],
        )
        if (own === undefined) return refuse('invalid', `${file.name} is no longer here. Take it out and add it again`)
      }
    }
    return size > mostInAnswer
      ? refuse('too_large', `The files of one answer take at most ${sizeText(mostInAnswer)}`)
      : undefined
  }
}
