import { z } from 'zod'
import { reactions } from '../model.ts'
import { refuse } from '../refusal.ts'
import { edit, key } from './edit.ts'
import { commentText } from './records.ts'

const notThere = () => refuse('not_there', 'There is no such comment')
export const commentEdits = [
  edit(
    {
      name: 'changeComment',
      says: 'Write your own comment anew',
      role: 'commenter',
      example: { comment: 'c_1', text: 'Called today, wants two quotes' },
    },
    { comment: key, text: commentText },
    (puts, { comment, text }, context) => {
      const found = puts.base.comments[comment]
      if (found === undefined) return notThere()
      if (found.by !== context.by) return refuse('not_allowed', `${found.byName} wrote this comment`)
      if (found.text === text) return undefined
      puts.set(`comments/${comment}/text`, text)
      puts.set(`comments/${comment}/edited`, context.now)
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
    { comment: key, with: z.enum(reactions), on: z.boolean().default(true) },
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
