import { Effect } from 'effect'
/** Hands a file to the person, as a download. */
export function saveFile(name: string, type: string, content: string | Uint8Array<ArrayBuffer>): void {
  const address = URL.createObjectURL(new Blob([content], { type })),
    link = document.createElement('a')
  link.href = address
  link.download = name.replaceAll(/[/\\:*?"<>|]/g, '-')
  link.click()
  // The browser needs the address until it has read the file.
  Effect.runFork(Effect.sync(() => URL.revokeObjectURL(address)).pipe(Effect.delay('1 minute')))
}
