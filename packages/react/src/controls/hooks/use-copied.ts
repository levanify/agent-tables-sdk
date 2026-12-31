import { useState } from 'react'
import { attempt } from '../../resource.ts'

/** Puts a text on the clipboard, and says whether it is there. */
export function useCopied(): readonly [boolean, (text: string, failed?: () => void) => void] {
  const [isCopied, set] = useState(false)
  const copy = (text: string, failed?: () => void) =>
    attempt(
      () => navigator.clipboard.writeText(text),
      () => set(true),
      failed,
    )
  return [isCopied, copy]
}
