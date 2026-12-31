import { explain, loosely, text } from '@agent-tables/engine/schema'
import { Result, Schema } from 'effect'

/** Where the pictures of maps come from. */
export interface MapTiles {
  /** Such as https://tile.example.com/{z}/{x}/{y}.png. */
  readonly tiles: string
  /** Who made the map. It is shown in a corner of it. */
  readonly credit?: string
}
const shape = Schema.Struct({
  tiles: text(500).check(
    Schema.makeFilter(
      (tiles: string) =>
        URL.canParse(tiles) &&
        new URL(tiles).protocol === 'https:' &&
        // A part of the name of the host would let one setting open many hosts.
        !/[{}%*;,'"\s]/.test(new URL(tiles).host) &&
        ['{z}', '{x}', '{y}'].every((part) => tiles.includes(part)),
      { message: 'The address of map tiles has to look like https://tile.example.com/{z}/{x}/{y}.png' },
    ),
  ),
  credit: Schema.optional(text(200)),
})
/** Checks what whoever runs this has set. A wrong setting stops the start, and not a map much later. */
export function readMaps(tiles = '', credit = ''): MapTiles | undefined {
  if (tiles.trim() === '') return undefined
  const read = loosely(shape)({ tiles: tiles.trim(), ...(credit.trim() === '' ? {} : { credit: credit.trim() }) })
  if (Result.isFailure(read)) throw new Error(explain(read.failure)[0]?.message ?? 'The settings of the map are wrong')
  const { tiles: address, credit: by } = read.success
  return { tiles: address, ...(by === undefined ? {} : { credit: by }) }
}
/** What a page of the app may load. Pictures come from here, and from the one host of the map tiles if there is one. */
export const pagePolicy = (maps?: MapTiles, isFramed = false): string =>
  [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    // A picture that somebody adds to a form is shown from their own browser, at a blob: address.
    `img-src 'self' data: blob:${maps === undefined ? '' : ` ${new URL(maps.tiles).origin}`}`,
    "font-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    `frame-ancestors ${isFramed ? '*' : "'none'"}`,
  ].join('; ')
