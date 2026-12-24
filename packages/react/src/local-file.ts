import { aboutContent, cleanName, type HeldFile, type Refusal, refuse, sizeText } from '@agent-tables/engine'
import { newId } from './host.ts'
import { say } from './words/say.ts'

const mostInFile = 25_000_000
/** A file as a base would name it, without sending it anywhere. */
export async function heldHere(
  file: File,
): Promise<{ readonly held: HeldFile; readonly content: ArrayBuffer } | Refusal> {
  const name = cleanName(file.name)
  if (file.size === 0) return refuse('invalid', say('{name} is empty', { name }))
  if (file.size > mostInFile)
    return refuse('too_large', say('{name} is larger than {size}', { name, size: sizeText(mostInFile) }))
  const content = await file.arrayBuffer()
  return {
    held: { id: `x_${newId()}`, name, size: file.size, ...aboutContent(new Uint8Array(content), name) },
    content,
  }
}
