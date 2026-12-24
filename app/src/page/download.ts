import { ServerError } from './server.ts'

function save(bytes: Blob, name: string): void {
  const link = document.createElement('a'),
    address = URL.createObjectURL(bytes)
  link.href = address
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(address), 10_000)
}
const longestSide = 8_000

/** The server draws the board as SVG. This browser turns it into a PNG if asked. */
export async function downloadPicture(board: string, title: string, type: 'svg' | 'png'): Promise<void> {
  const response = await fetch(`/api/boards/${board}/picture.svg`)
  if (!response.ok) throw new ServerError(response.status, 'The picture could not be made')
  const svg = await response.text(),
    name = title.replaceAll(/[\\/:*?"<>|]/g, ' ').trim() || 'Board'
  if (type === 'svg') return save(new Blob([svg], { type: 'image/svg+xml' }), `${name}.svg`)
  const picture = new Image()
  picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  await picture.decode()
  const scale = Math.min(2, longestSide / Math.max(picture.naturalWidth, picture.naturalHeight))
  const canvas = new OffscreenCanvas(
      Math.max(1, picture.naturalWidth * scale),
      Math.max(1, picture.naturalHeight * scale),
    ),
    context = canvas.getContext('2d')
  if (context === null) throw new Error('This browser cannot make a PNG')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(picture, 0, 0, canvas.width, canvas.height)
  save(await canvas.convertToBlob({ type: 'image/png' }), `${name}.png`)
}
