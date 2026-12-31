import type { FieldOf } from '@agent-tables/engine'
import { Effect, Schedule } from 'effect'
import { type ReactNode, type RefCallback, useState } from 'react'
import { Popup } from '../controls/popup.tsx'
import { IconPress, Press } from '../controls/press.tsx'
import { say } from '../words/say.ts'

type Code = FieldOf<'barcode'>['code']
interface Detector {
  readonly detect: (from: ImageBitmapSource) => Promise<readonly { readonly rawValue: string }[]>
}
interface DetectorKind {
  new (options: { readonly formats: readonly string[] }): Detector
  readonly getSupportedFormats: () => Promise<readonly string[]>
}
/** What browsers call each kind. Some read a UPC-A as an EAN-13 that starts with 0. */
const formats: Readonly<Record<Code, readonly string[]>> = {
  qr: ['qr_code'],
  code128: ['code_128'],
  code39: ['code_39'],
  ean13: ['ean_13'],
  ean8: ['ean_8'],
  upca: ['upc_a', 'ean_13'],
}
const noReader = () =>
  say('This browser cannot read barcodes. Chrome on Android and on a Mac can. Here you can type the code instead.')
const kindOfDetector = (): DetectorKind | undefined =>
  (globalThis as { readonly BarcodeDetector?: DetectorKind }).BarcodeDetector
/** Something that reads this kind of code. Undefined if the browser has none. */
const detectorFor = Effect.fnUntraced(function* (code: Code) {
  const Kind = kindOfDetector(),
    known = Kind === undefined ? [] : yield* fromBrowser(() => Kind.getSupportedFormats()),
    fit = formats[code].filter((format) => known.includes(format))
  return Kind === undefined || fit.length === 0 ? undefined : new Kind({ formats: fit })
})
/** What the browser gives, or its error as it is. */
const fromBrowser = <T,>(ask: () => Promise<T>): Effect.Effect<T, NotGiven> =>
  Effect.tryPromise({ try: ask, catch: (cause) => ({ cause }) })
interface NotGiven {
  readonly cause: unknown
}
export const readAs = (code: Code, raw: string): string =>
  code === 'upca' && /^0\d{12}$/.test(raw) ? raw.slice(1) : raw
const codeIn = (detector: Detector, code: Code, from: ImageBitmapSource): Effect.Effect<string | undefined, NotGiven> =>
  Effect.map(
    fromBrowser(() => detector.detect(from)),
    ([first]) => (first === undefined || first.rawValue === '' ? undefined : readAs(code, first.rawValue)),
  )
const cameraProblem = ({ cause }: NotGiven): string => {
  const name = cause instanceof DOMException ? cause.name : ''
  return name === 'NotAllowedError'
    ? say('Your browser does not let this page use the camera. Allow it there, or choose a picture of the code.')
    : name === 'NotFoundError' || name === 'OverconstrainedError'
      ? say('There is no camera here. Choose a picture of the code instead.')
      : say('The camera did not start. Choose a picture of the code instead.')
}
/** Shows the camera in a video and looks for a code until there is one. The camera goes off when this ends. */
const watch = Effect.fnUntraced(function* (video: HTMLVideoElement, code: Code) {
  const detector = yield* detectorFor(code),
    { mediaDevices } = navigator
  if (detector === undefined) return yield* Effect.fail(noReader())
  const camera = Effect.acquireRelease(
    mediaDevices === undefined
      ? Effect.fail<NotGiven>({ cause: undefined })
      : fromBrowser(() => mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })),
    (stream) =>
      Effect.sync(() => {
        for (const track of stream.getTracks()) track.stop()
        video.srcObject = null
      }),
  )
  video.srcObject = yield* camera
  yield* fromBrowser(() => video.play())
  // A frame that is not ready yet is an error, and the next one may be fine.
  const look = codeIn(detector, code, video).pipe(Effect.catch(() => Effect.succeed(undefined)))
  return yield* Effect.repeat(look, { until: (text) => text !== undefined, schedule: Schedule.spaced(150) })
})

/** Reads a code with the camera or from a picture. Nothing leaves the browser but the text that was read. */
export function Scanner({
  field,
  found,
  close,
}: {
  readonly field: Pick<FieldOf<'barcode'>, 'name' | 'code'>
  readonly found: (text: string) => void
  readonly close: () => void
}): ReactNode {
  const canRead = kindOfDetector() !== undefined
  const [problem, setProblem] = useState(canRead ? undefined : noReader()),
    [isBlind, setBlind] = useState(false),
    // Made once, so that a change by somebody else does not start the camera again.
    [camera] = useState(
      (): RefCallback<HTMLVideoElement> => (video) => {
        if (video === null) return undefined
        const over = new AbortController(),
          failed = (says: string) => {
            setBlind(true)
            setProblem(says)
          }
        Effect.runFork(
          Effect.match(Effect.scoped(watch(video, field.code)), {
            onSuccess: (text) => text !== undefined && found(text),
            onFailure: (why) => failed(typeof why === 'string' ? why : cameraProblem(why)),
          }),
          { signal: over.signal },
        )
        return () => over.abort()
      },
    )
  const readPicture = (file: File) =>
    Effect.gen(function* () {
      const detector = yield* detectorFor(field.code)
      if (detector === undefined) return yield* Effect.fail(noReader())
      const text = yield* codeIn(detector, field.code, yield* fromBrowser(() => createImageBitmap(file)))
      if (text !== undefined) return text
      return yield* Effect.fail(say('No such code was found in this picture. Try a sharper or closer one.'))
    }).pipe(
      Effect.match({
        onSuccess: found,
        onFailure: (why) =>
          setProblem(typeof why === 'string' ? why : say('This file could not be read as a picture.')),
      }),
    )
  return (
    <Popup says={say('Scan {name}', { name: field.name })} close={close} wide>
      <div className="at-scanner">
        {canRead ? (
          <>
            {isBlind ? null : (
              <video ref={camera} className="at-camera" muted playsInline aria-label={say('What the camera sees')} />
            )}
            <label className="ao-field">
              {isBlind ? say('Read it from a picture') : say('Or read it from a picture')}
              <input
                data-start=""
                className="ao-input"
                type="file"
                accept="image/*"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0]
                  if (file !== undefined) Effect.runFork(readPicture(file))
                }}
              />
            </label>
          </>
        ) : null}
        {problem === undefined ? null : (
          <p className="ao-wrong" role="alert">
            {problem}
          </p>
        )}
        <Press says={say('Close')} look="plain" onPress={close} />
      </div>
    </Popup>
  )
}
/** The button at a barcode field. It stays where scanning does not work, and says so when it is pressed. */
export function ScanPress({
  field,
  found,
}: {
  readonly field: Pick<FieldOf<'barcode'>, 'name' | 'code'>
  readonly found: (text: string) => void
}): ReactNode {
  const [isOpen, setOpen] = useState(false)
  return (
    <span className="at-anchor">
      <IconPress icon="camera" says={say('Scan {name}', { name: field.name })} onPress={() => setOpen(true)} />
      {isOpen ? (
        <Scanner
          field={field}
          close={() => setOpen(false)}
          found={(text) => {
            setOpen(false)
            found(text)
          }}
        />
      ) : null}
    </span>
  )
}
