/** The page as `pnpm build` made it. Each file has one address, and nothing else in the folder has any. */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { extname, join, relative, sep } from 'node:path'
import { type Route, route } from '@agent-kit/product/effect'
import { type MapTiles, mayBeFramed, pagePolicy } from '@agent-tables/server'
import { Effect } from 'effect'

const types: Readonly<Record<string, string>> = {
  ...{ html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8' },
  ...{ json: 'application/json', map: 'application/json', webmanifest: 'application/manifest+json' },
  ...{ svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon', webp: 'image/webp', woff2: 'font/woff2' },
  txt: 'text/plain; charset=utf-8',
}
/** Pages that can be framed have an address of their own. The page works out what to show there. */
const framed = ['/form/:base/:form', '/embed', '/embed/'] as const

/** Read once, when the server starts. */
export function pageFiles(folder: string, maps: MapTiles | undefined): readonly Route[] {
  // Without a build there is no page, and the server still answers agents and programs.
  if (!existsSync(folder)) return []
  const routes: Route[] = []
  for (const one of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!one.isFile()) continue
    const at = join(one.parentPath, one.name),
      content = new Uint8Array(readFileSync(at)),
      address = `/${relative(folder, at).replaceAll(sep, '/')}` as const,
      type = types[extname(at).slice(1)] ?? 'application/octet-stream'
    const page = ({ url }: { readonly url: URL }) =>
      Effect.succeed(
        new Response(content, {
          headers: {
            'Content-Type': type,
            ...(type.startsWith('text/html')
              ? {
                  'Content-Security-Policy': pagePolicy(maps, mayBeFramed(url.pathname)),
                  'Cache-Control': 'no-cache',
                }
              : {}),
            // Their names say what is in them, so another content has another name.
            ...(address.startsWith('/assets/') ? { 'Cache-Control': 'public, max-age=31536000, immutable' } : {}),
          },
        }),
      )
    const addresses = address === '/index.html' ? ([address, '/', ...framed] as const) : [address]
    routes.push(...addresses.map((one) => route('GET', one, page)))
  }
  return routes
}
