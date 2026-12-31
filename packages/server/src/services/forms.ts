import { createHmac, timingSafeEqual } from 'node:crypto'
import { Database } from '@agent-kit/database/effect'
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
  isSection,
  type OpenForm,
  sizeText,
} from '@agent-tables/engine'
import { Context, Effect, Layer, Schema, type Scope } from 'effect'
import { type Fails, orRefuse, refuse } from '../data/refusals.ts'
import type { FileLimits } from '../rules/files.ts'
import { momentOf } from '../rules/moments.ts'
import type { Actor } from '../rules/people.ts'
import { printOf } from '../rules/tokens.ts'
import { Automation } from './automation.ts'
import { Bases, mayNotPublish, notAll } from './bases.ts'
import { Changes } from './changes.ts'
import { Crowd } from './crowd.ts'
import { Files } from './files.ts'
import { Going } from './going.ts'
import { Limits } from './limits.ts'
import { hashPassword, passwordMatches } from './passwords.ts'
import { Time } from './time.ts'
import { turnFor } from './turn-for.ts'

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

/** How large a file may be that comes through a form. */
export const mostFor = (limits: FileLimits): number => Math.min(mostInFile, limits.file)
/** Signed with the hash of the password, so a new password ends the passes of the one before. */
const passFor = (base: string, form: string, hash: string, until: number): string =>
  `${until}.${createHmac('sha256', hash).update(`${base}/${form}/${until}`).digest('hex')}`
function passes(now: number, { base, form, pass }: Door, hash: string): boolean {
  const until = Number(/^\d{1,15}(?=\.)/.exec(pass)?.[0] ?? 0),
    wanted = passFor(base, form, hash, until)
  return timingSafeEqual(Buffer.from(printOf(pass)), Buffer.from(printOf(wanted))) && until > now
}
function fileQuestion({ form, table }: OpenForm, id: string) {
  const field = table.fields[id],
    question = form.questions.find((item) => !isSection(item) && item.field === id)
  return field?.kind === 'files' && question !== undefined && !isSection(question) && isAsked(field, question)
    ? question
    : undefined
}
const noQuestion = () => refuse('not_there', 'This form does not ask for a file there')

/** What people without an account do with a form: open it, with a password if it has one, and add files to an answer. */
export class Forms extends Context.Service<
  Forms,
  {
    /** In bytes. */
    readonly mostInFile: number
    readonly open: (door: Door) => Effect.Effect<OpenForm, Fails>
    /** Gives a pass for the right password. */
    readonly unlock: (
      base: string,
      form: string,
      password: string,
      visitor: string,
    ) => Effect.Effect<{ readonly pass: string }, Fails>
    /** Only its hash is kept, beside the base: a base goes to the browser of everybody who has it. */
    readonly setPassword: (
      actor: Actor,
      base: string,
      key: string,
      password: string | null,
    ) => Effect.Effect<{ readonly form: string; readonly hasPassword: boolean }, Fails>
    /** The forms that this person sees and that have a password, and since when. */
    readonly passwords: (
      actor: Actor,
      base: string,
    ) => Effect.Effect<readonly { readonly form: string; readonly changed: string }[], Fails>
    /** The records that a link question offers, by name. */
    readonly search: (door: Door, field: string, words: string, visitor: string) => Effect.Effect<Found, Fails>
    /**
     * Whether a file may come in, asked before any of it is read. `length` is what the sender says, if anything. It
     * counts as on its way until the scope ends.
     */
    readonly startUpload: (
      door: Door,
      field: string,
      length: number | undefined,
      visitor: string,
    ) => Effect.Effect<void, Fails, Scope.Scope>
    /** Keeps a file for an answer to this form. Nobody can read it back without access to the base. */
    readonly addFile: (door: Door, field: string, name: string, content: Uint8Array) => Effect.Effect<HeldFile, Fails>
    readonly submit: (door: Door, answers: Answers) => Effect.Effect<void, Fails>
  }
>()('tables/Forms') {
  static readonly layer = Layer.effect(
    Forms,
    Effect.gen(function* () {
      const db = yield* Database,
        automation = yield* Automation,
        bases = yield* Bases,
        changes = yield* Changes,
        files = yield* Files,
        going = yield* Going,
        time = yield* Time,
        turn = turnFor(changes, yield* Crowd)
      // Kept apart, so that many visitors cannot push out what is counted for a form.
      const both = (lasts: number) => ({ visitor: new Limits(lasts), form: new Limits(lasts) }),
        tried = both(15 * minute),
        uploaded = both(hour),
        // In bytes.
        sent = new Limits(hour),
        searched = both(minute),
        sending = new Map<string, number>(),
        largest = mostFor(files.limits)
      const tooLarge = () => refuse('too_large', `A file takes at most ${sizeText(largest)}`)

      // Files that nobody sent go after a day, also when nobody adds another one.
      let callOff: Effect.Effect<void> = Effect.void
      const plan: Effect.Effect<void> = Effect.suspend(() =>
        Effect.map(time.after(hour, tidy), (off) => {
          callOff = off
        }),
      )
      const tidy: Effect.Effect<void> = Effect.andThen(
        plan,
        going.watch(files.tidy).pipe(Effect.ignoreCause({ log: 'Error', message: 'Something that was due failed:' })),
      )
      yield* plan
      yield* Effect.addFinalizer(() => Effect.suspend(() => callOff))

      const hashOf = (base: string, form: string) =>
        Effect.map(
          db.one<{ hash: string }>('SELECT hash FROM form_passwords WHERE base = $1 AND form = $2', [base, form]),
          (row) => row?.hash,
        )
      const open = Effect.fn('Forms.open')(function* (door: Door): Effect.fn.Return<OpenForm, Fails> {
        const { base, form } = door,
          open = yield* automation.form(base, form),
          hash = yield* hashOf(base, form)
        return hash === undefined || passes(yield* time.now, door, hash)
          ? open
          : yield* refuse('needs_password', 'This form needs a password')
      })

      /** Files from forms may take half of what a base has room for, and a quarter of that before they are sent. */
      const hasRoom = Effect.fnUntraced(function* (base: string, size: number) {
        const row = yield* db.one<{ held: number | null; waiting: number | null }>(
            `SELECT sum(f.size) AS held, sum(f.size) FILTER (WHERE NOT f.used) AS waiting
             FROM form_files g JOIN base_files f ON f.base = g.base AND f.id = g.file WHERE g.base = $1`,
            [base],
          ),
          most = files.limits.base / 2
        if (Number(row?.held ?? 0) + size > most || Number(row?.waiting ?? 0) + size > most / 4)
          return yield* refuse(
            'too_large',
            'This form has no room for more files right now. Try again later, or send it without',
          )
      })
      /** Counts an upload, or says why it may not begin. Nothing waits here, so those that start together all count. */
      const count = (now: number, { base, form }: Door, size: number, visitor: string): string | undefined => {
        const own = sending.get(visitor) ?? 0,
          all = [...sending.values()].reduce((sum, count) => sum + count, 0)
        if (own >= atOnce.visitor || all >= atOnce.all) return 'Many files are on their way. Try again in a moment'
        if (
          !uploaded.visitor.take(now, visitor, uploads.visitor) ||
          !sent.take(now, visitor, mostInHour, size) ||
          !uploaded.form.take(now, `${base}/${form}`, uploads.form)
        )
          return 'That is a lot of files. Try again in an hour'
        sending.set(visitor, own + 1)
        return undefined
      }
      const uncount = (visitor: string): void => {
        const left = (sending.get(visitor) ?? 1) - 1
        if (left === 0) sending.delete(visitor)
        else sending.set(visitor, left)
      }

      /** Refuses files that were not sent through this question, or were used before, and records that it does not offer. */
      const refuseStrange = Effect.fnUntraced(function* (
        door: Door,
        { table }: OpenForm,
        values: ReturnType<typeof asked>['values'],
      ) {
        const held = yield* bases.wholeOpen(door.base),
          form = held?.base.forms[door.form]
        let size = 0
        for (const [id, value] of Object.entries(values)) {
          const field = table.fields[id]
          if (field?.kind === 'link' && Array.isArray(value))
            if (held === undefined || form === undefined || !areOffered(held.base, form, id, value))
              return yield* refuse(
                'invalid',
                `${field.name}: Something you chose is no longer on the list. Choose again`,
              )
          if (field?.kind !== 'files') continue
          for (const file of filesIn(value)) {
            size += file.size
            const own = yield* db.one(
              `SELECT 1 FROM form_files g JOIN base_files f ON f.base = g.base AND f.id = g.file
               WHERE g.base = $1 AND g.file = $2 AND g.form = $3 AND g.field = $4 AND NOT f.used`,
              [door.base, file.id, door.form, id],
            )
            if (own === undefined)
              return yield* refuse('invalid', `${file.name} is no longer here. Take it out and add it again`)
          }
        }
        if (size > mostInAnswer)
          return yield* refuse('too_large', `The files of one answer take at most ${sizeText(mostInAnswer)}`)
      })

      return Forms.of({
        mostInFile: largest,
        open,
        unlock: Effect.fn('Forms.unlock')(function* (base, form, password, visitor) {
          yield* automation.form(base, form)
          const hash = yield* hashOf(base, form)
          if (hash === undefined) return { pass: '' }
          const place = `${base}/${form}`,
            own = `${place} ${visitor}`,
            now = yield* time.now
          // Counted before the password is checked, so that tries sent at the same time all count.
          if (!tried.visitor.take(now, own, tries.visitor) || !tried.form.take(now, place, tries.form))
            return yield* refuse('too_many', 'Too many tries. Wait 15 minutes and try again')
          if (!(yield* passwordMatches(password, hash))) return yield* refuse('not_allowed', 'This password is wrong')
          tried.visitor.giveBack(own)
          tried.form.giveBack(place)
          return { pass: passFor(base, form, hash, (yield* time.now) + passLasts) }
        }),
        setPassword: Effect.fn('Forms.setPassword')(function* (actor, base, key, password) {
          const hash = password === null ? null : yield* hashPassword(password)
          // Every refusal comes before the one thing that is written.
          return yield* turn(actor, base, () =>
            Effect.gen(function* () {
              const open = yield* bases.open(actor, base, 'editor')
              if (open.limited) return yield* notAll('you cannot set up its forms. Ask an owner')
              const form = yield* orRefuse(find('form', open.base.forms, key))
              // Whoever knows the new one could tell it to anybody, so it opens the form as much as no password does.
              if (!actor.mayPublish && (yield* hashOf(base, form.id)) !== undefined) return yield* mayNotPublish()
              if (hash === null)
                yield* db.run('DELETE FROM form_passwords WHERE base = $1 AND form = $2', [base, form.id])
              else
                yield* db.run(
                  `INSERT INTO form_passwords VALUES ($1, $2, $3, $4)
                   ON CONFLICT (base, form) DO UPDATE SET hash = excluded.hash, changed = excluded.changed`,
                  [base, form.id, hash, momentOf(yield* time.now)],
                )
              return { form: form.id, hasPassword: hash !== null }
            }),
          )
        }),
        passwords: Effect.fn('Forms.passwords')(function* (actor, base) {
          const open = yield* bases.open(actor, base),
            rows = yield* db.all<{ form: string; changed: string }>(
              'SELECT form, changed FROM form_passwords WHERE base = $1 ORDER BY form',
              [base],
            )
          return rows.filter(({ form }) => open.base.forms[form] !== undefined)
        }),
        search: Effect.fn('Forms.search')(function* (door, field, words, visitor) {
          yield* open(door)
          const held = yield* bases.wholeOpen(door.base),
            form = held?.base.forms[door.form],
            now = yield* time.now
          if (held === undefined || form === undefined) return yield* refuse('not_there', 'This form is closed')
          return searched.visitor.take(now, visitor, searches.visitor) &&
            searched.form.take(now, `${door.base}/${door.form}`, searches.form)
            ? yield* orRefuse(findOffered(held.base, form, field, words))
            : yield* refuse('too_many', 'That was a lot of searching. Try again in a minute')
        }),
        startUpload: Effect.fn('Forms.startUpload')(function* (door, field, length, visitor) {
          if (fileQuestion(yield* open(door), field) === undefined) return yield* noQuestion()
          if (length !== undefined && length > largest) return yield* tooLarge()
          const size = length ?? largest
          yield* hasRoom(door.base, size)
          const now = yield* time.now,
            no = yield* Effect.acquireRelease(
              Effect.sync(() => count(now, door, size, visitor)),
              (no) => (no === undefined ? Effect.sync(() => uncount(visitor)) : Effect.void),
            )
          if (no !== undefined) return yield* refuse('too_many', no)
        }),
        addFile: Effect.fn('Forms.addFile')(function* (door, field, name, content) {
          const question = fileQuestion(yield* open(door), field)
          if (question === undefined) return yield* noQuestion()
          if (content.length > largest) return yield* tooLarge()
          const about = files.about(name, content),
            isPdf = about.type === 'application/pdf' && Buffer.from(content.subarray(0, 1024)).includes('%PDF-')
          if (question.takes === 'pictures' && !isPicture(about))
            return yield* refuse(
              'invalid',
              `${about.name} is not a picture that can be shown. Send a PNG, JPEG, GIF, WebP or AVIF`,
            )
          if (question.takes === 'pdf' && !isPdf) return yield* refuse('invalid', `${about.name} is not a PDF`)
          return yield* files.add(door.base, `form ${door.form}`, name, content, {
            refuses: hasRoom(door.base, content.length),
            note: (file) =>
              db.run('INSERT INTO form_files VALUES ($1, $2, $3, $4)', [door.base, file, door.form, field]),
          })
        }),
        submit: Effect.fn('Forms.submit')(function* (door, answers) {
          // Asked once more with the answer, because a file can be used once.
          const refuses = (open: OpenForm) => {
            const { values, wrong } = asked(open, answers)
            return Object.keys(wrong).length === 0 ? refuseStrange(door, open, values) : Effect.void
          }
          yield* refuses(yield* open(door))
          yield* automation.submit(door.base, door.form, answers, refuses)
        }),
      })
    }),
  )
}
