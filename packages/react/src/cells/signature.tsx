import {
  type Cell,
  type FieldOf,
  type Ink,
  inkOf,
  inkSheet,
  type Json,
  longestSigned,
  signedAs,
} from '@agent-tables/engine'
import { type PointerEvent, type ReactNode, useState } from 'react'
import { Dialog } from '../controls/dialog.tsx'
import { Press } from '../controls/press.tsx'
import { say } from '../words/say.ts'
import { inkFrom, inkPath } from './ink.ts'

const sheet = `0 0 ${inkSheet.width} ${inkSheet.height}`
/** A signature as it was drawn or typed. It fills the box that it is in. */
export function SignatureShow({ value }: { readonly value: Cell }): ReactNode {
  const name = signedAs(value),
    ink = inkOf(value)
  if (name !== undefined)
    return (
      <span className="at-signed-name" title={say('Signed with a typed name: {name}', { name })}>
        {name}
      </span>
    )
  return ink === undefined ? null : (
    <svg className="at-ink" viewBox={sheet} role="img" aria-label={say('Signed')}>
      <path d={inkPath(ink)} />
    </svg>
  )
}

/** A sheet to sign on with a mouse, finger or pen, and a box for who would rather type. */
export function SignaturePad({
  value,
  label,
  save,
}: {
  readonly value: Cell
  readonly label: string
  readonly save: (value: Json) => void
}): ReactNode {
  const [line, setLine] = useState<Ink[number]>([]),
    [isFull, setFull] = useState(false)
  const ink = inkOf(value) ?? [],
    name = signedAs(value) ?? '',
    shown = line.length === 0 ? ink : [...ink, line]
  const dotsOf = (event: PointerEvent<SVGSVGElement>): Ink[number] => {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect(),
      // A fast pen moves several times between two frames.
      moves = event.nativeEvent.getCoalescedEvents?.() ?? [],
      inside = (value: number, most: number) => Math.max(0, Math.min(most, value))
    return (moves.length === 0 ? [event.nativeEvent] : moves).map(({ clientX, clientY }) => [
      inside(((clientX - left) / width) * inkSheet.width, inkSheet.width),
      inside(((clientY - top) / height) * inkSheet.height, inkSheet.height),
    ])
  }
  const end = () => {
    if (line.length === 0) return
    const kept = inkFrom([...ink, line])
    setLine([])
    setFull(kept === undefined)
    if (kept !== undefined) save(kept)
  }
  return (
    <span className="at-sign" role="group" aria-label={label}>
      <svg
        className="at-ink at-ink-sheet"
        viewBox={sheet}
        role="img"
        aria-label={
          shown.length === 0 ? say('Nothing is drawn yet. You can type your name below instead') : say('Your signature')
        }
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          setLine(dotsOf(event))
        }}
        onPointerMove={(event) => {
          const dots = dotsOf(event)
          setLine((before) => (before.length === 0 ? before : [...before, ...dots]))
        }}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <path className="at-ink-line" d={`M30 160H${inkSheet.width - 30}`} />
        <path d={inkPath(shown)} />
      </svg>
      <span className="ao-row">
        <input
          className="ao-input"
          aria-label={say('{label}: type your name instead of drawing', { label })}
          placeholder={say('Or type your name')}
          maxLength={longestSigned}
          value={name}
          onChange={(event) =>
            save(event.currentTarget.value.trim() === '' ? null : `typed:${event.currentTarget.value}`)
          }
        />
        <Press
          says={say('Clear')}
          off={value === undefined || value === ''}
          onPress={() => {
            setFull(false)
            save(null)
          }}
        />
      </span>
      {isFull ? (
        <span className="ao-wrong" role="alert">
          {say('That was too much to keep. Clear it and sign with fewer lines')}
        </span>
      ) : null}
    </span>
  )
}
/** Signs one record. Nothing is kept until the person says so. */
export function SignDialog({
  field,
  value,
  save,
  close,
}: {
  readonly field: FieldOf<'signature'>
  readonly value: Cell
  readonly save: (value: Json) => void
  readonly close: () => void
}): ReactNode {
  const [next, setNext] = useState<Json>((value as Json | undefined) ?? null)
  return (
    <Dialog
      title={field.name}
      close={close}
      done={() => {
        save(next)
        close()
      }}
    >
      <SignaturePad value={(next ?? undefined) as Cell} label={field.name} save={setNext} />
    </Dialog>
  )
}
/** The signature of a record, large, with a button to sign. */
export function SignatureField({
  field,
  value,
  save,
}: {
  readonly field: FieldOf<'signature'>
  readonly value: Cell
  readonly save: (value: Json) => void
}): ReactNode {
  const [isOpen, setOpen] = useState(false)
  return (
    <span className="at-signed">
      {value === undefined ? null : <SignatureShow value={value} />}
      <Press
        icon="pen"
        look="plain"
        says={value === undefined ? say('Sign') : say('Sign again')}
        label={`${value === undefined ? say('Sign') : say('Sign again')}: ${field.name}`}
        onPress={() => setOpen(true)}
      />
      {isOpen ? <SignDialog field={field} value={value} save={save} close={() => setOpen(false)} /> : null}
    </span>
  )
}
