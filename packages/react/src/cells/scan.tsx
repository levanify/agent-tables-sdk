import type { FieldOf } from '@agent-tables/engine'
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
async function detectorFor(code: Code): Promise<Detector | undefined> {
  const Kind = kindOfDetector(),
    known = (await Kind?.getSupportedFormats()) ?? [],
    fit = formats[code].filter((format) => known.includes(format))
  return Kind === undefined || fit.length === 0 ? undefined : new Kind({ formats: fit })
}
export const readAs = (code: Code, raw: string): string =>
  code === 'upca' && /^0\d{12}$/.test(raw) ? raw.slice(1) : raw
async function codeIn(detector: Detector, code: Code, from: ImageBitmapSource): Promise<string | undefined> {
  const [first] = await detector.detect(from)
  return first === undefined || first.rawValue === '' ? undefined : readAs(code, first.rawValue)
}
const cameraProblem = (error: unknown): string => {
  const name = error instanceof DOMException ? error.name : ''
  return name === 'NotAllowedError'
    ? say('Your browser does not let this page use the camera. Allow it there, or choose a picture of the code.')
    : name === 'NotFoundError' || name === 'OverconstrainedError'
      ? say('There is no camera here. Choose a picture of the code instead.')
      : say('The camera did not start. Choose a picture of the code instead.')
}
/** Shows the camera in a video and looks for a code until there is one. Gives what turns the camera off. */
function watch(
  video: HTMLVideoElement,
  code: Code,
  found: (text: string) => void,
  tell: (problem: string) => void,
): () => void {
  let isOver = false,
    stream: MediaStream | undefined
  const stop = () => {
    isOver = true
    for (const track of stream?.getTracks() ?? []) track.stop()
    video.srcObject = null
  }
  const look = async () => {
    const detector = await detectorFor(code)
    if (isOver) return
    if (detector === undefined) return tell(noReader())
    if (navigator.mediaDevices === undefined) return tell(cameraProblem(undefined))
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
    if (isOver) return stop()
    video.srcObject = stream
    await video.play()
    while (!isOver) {
      // A frame that is not ready yet is an error, and the next one may be fine.
      const text = await codeIn(detector, code, video).catch(() => undefined)
      if (text !== undefined && !isOver) {
        stop()
        return found(text)
      }
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
  }
  look().catch((error: unknown) => {
    if (!isOver) tell(cameraProblem(error))
  })
  return stop
}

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
      (): RefCallback<HTMLVideoElement> => (video) =>
        video === null
          ? undefined
          : watch(video, field.code, found, (says) => {
              setBlind(true)
              setProblem(says)
            }),
    )
  const readPicture = async (file: File | undefined) => {
    if (file === undefined) return
    try {
      const detector = await detectorFor(field.code)
      if (detector === undefined) return setProblem(noReader())
      const text = await codeIn(detector, field.code, await createImageBitmap(file))
      if (text === undefined) setProblem(say('No such code was found in this picture. Try a sharper or closer one.'))
      else found(text)
    } catch {
      setProblem(say('This file could not be read as a picture.'))
    }
  }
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
                onChange={(event) => void readPicture(event.currentTarget.files?.[0])}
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
