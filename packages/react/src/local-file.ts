import { aboutContent, cleanName, type HeldFile, type Refusal, refuse, sizeText } from '@agent-tables/engine'
import { newId } from './host.ts'

const mostInFile = 25_000_000
/** A file as a base would name it, without sending it anywhere. */
export async function heldHere(
  file: File,
): Promise<{ readonly held: HeldFile; readonly content: ArrayBuffer } | Refusal> {
  const name = cleanName(file.name)
  if (file.size === 0) return refuse('invalid', `${name} is empty`)
  if (file.size > mostInFile) return refuse('too_large', `${name} is larger than ${sizeText(mostInFile)}`)
  const content = await file.arrayBuffer()
  return {
    held: { id: `x_${newId()}`, name, size: file.size, ...aboutContent(new Uint8Array(content), name) },
    content,
  }
}
