import { isRefusal, sizeText } from '@agent-tables/engine'
import { text } from '@agent-tables/engine/schema'
import { Schema } from 'effect'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { answer, atMost, body, nameSent } from './answers.ts'
import type { Door } from './forms.ts'
import type { Parts } from './http.ts'
import { visitorOf } from './visitors.ts'

/** Forms, for people without an account. */
export function formRoutes({ forms, proxies }: Parts): Hono {
  const app = new Hono()
  const visitor = (c: Context) => visitorOf(c, proxies),
    little = atMost(0.01)
  const door = (c: Context): Door => ({
    base: c.req.param('base') ?? '',
    form: c.req.param('form') ?? '',
    pass: c.req.header('X-Form-Pass') ?? '',
  })
  app.get('/:base/:form', async (c) => {
    const open = await forms.open(door(c))
    return answer(c, isRefusal(open) ? open : { ...open, mostInFile: forms.mostInFile })
  })
  app.post('/:base/:form/pass', little, async (c) => {
    const { password } = await body(c, Schema.Struct({ password: text(200) })),
      { base, form } = door(c)
    return answer(c, await forms.unlock(base, form, password, visitor(c)))
  })
  app.post('/:base/:form/records', little, async (c) => {
    const { field, search } = await body(c, Schema.Struct({ field: Schema.String, search: text(200) }))
    return answer(c, await forms.search(door(c), field, search, visitor(c)))
  })
  app.post(
    '/:base/:form/files/:field',
    async (c, next) => {
      const said = c.req.header('Content-Length'),
        done = await forms.startUpload(
          door(c),
          c.req.param('field'),
          said === undefined ? undefined : Number(said),
          visitor(c),
        )
      if (isRefusal(done)) return answer(c, done)
      try {
        return await next()
      } finally {
        done()
      }
    },
    bodyLimit({
      maxSize: forms.mostInFile,
      onError: (c) =>
        c.json({ refused: 'too_large', message: `A file takes at most ${sizeText(forms.mostInFile)}` }, 413),
    }),
    async (c) => {
      const content = new Uint8Array(await c.req.arrayBuffer()),
        file = await forms.addFile(door(c), c.req.param('field'), nameSent(c), content)
      return answer(c, isRefusal(file) ? file : { file })
    },
  )
  app.post(
    '/:base/:form',
    async (c, next) => {
      const open = await forms.open(door(c))
      return isRefusal(open) ? answer(c, open) : await next()
    },
    atMost(2),
    async (c) => {
      const { answers } = await body(c, Schema.Struct({ answers: Schema.Record(Schema.String, Schema.Json) }))
      return answer(c, await forms.submit(door(c), answers))
    },
  )
  return app
}
