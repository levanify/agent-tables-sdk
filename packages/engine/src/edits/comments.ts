import { Schema } from 'effect'
import { reactions } from '../model.ts'
import { isRefusal, refuse } from '../refusal.ts'
import { withDefault } from '../schema.ts'
import { edit, key } from './edit.ts'
import { commentFiles, commentText, filesOfComment } from './records.ts'

const notThere = () => refuse('not_there', 'There is no such comment')
export const commentEdits = [
  edit(
    {
      name: 'changeComment',
      says: 'Write your own comment anew, or change its files. What is left out stays',
      role: 'commenter',
      example: { comment: 'c_1', text: 'Called today, wants two quotes' },
    },
    { comment: key, text: Schema.optional(commentText), files: commentFiles },
    (puts, { comment, text, files }, context) => {
      const found = puts.base.comments[comment]
      if (found === undefined) return notThere()
      if (found.by !== context.by) return refuse('not_allowed', `${found.byName} wrote this comment`)
      const next = { text: text ?? found.text, files: files ?? found.files ?? [] },
        kept = filesOfComment(next.text, next.files)
      if (isRefusal(kept)) return kept
      puts.set(`comments/${comment}/text`, next.text)
      puts.set(`comments/${comment}/files`, kept.files ?? null)
      if (puts.done().length > 0) puts.set(`comments/${comment}/edited`, context.now)
      return undefined
    },
  ),
  edit(
    {
      name: 'reactToComment',
      says: 'React to a comment, or take your reaction back',
      role: 'commenter',
      example: { comment: 'c_1', with: 'yes' },
    },
    { comment: key, with: Schema.Literals(reactions), on: Schema.Boolean.pipe(withDefault(true)) },
    (puts, { comment, with: word, on }, { by, byName }) => {
      const found = puts.base.comments[comment]
      if (found === undefined) return notThere()
      const at = `${word}_${by}`,
        next = on ? { with: word, by, byName } : null
      if (found.reactions !== undefined) puts.set(`comments/${comment}/reactions/${at}`, next)
      else if (on) puts.set(`comments/${comment}/reactions`, { [at]: next })
      return undefined
    },
  ),
]
