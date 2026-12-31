import { Layer } from 'effect'
import { Automation } from './automation.ts'
import { ChangeHooks } from './change-hooks.ts'
import { Connections } from './connections.ts'
import { Counts } from './counts.ts'
import { type Mail, Mailer } from './mail.ts'
import { Post } from './post.ts'
import { Runner } from './runner.ts'
import { Runs } from './runs.ts'
import { Schedules } from './schedules.ts'
import { Scripts } from './scripts.ts'
import { Sends } from './sends.ts'
import { Webhooks } from './webhooks.ts'

/** Workflows, with what they send, and the programs that hear of changes. It builds on the core. */
export const workLayer = ({ sendTo, mail }: { readonly sendTo: readonly string[]; readonly mail?: Mail | undefined }) =>
  Automation.layer.pipe(
    Layer.provide(Runner.layer),
    Layer.provide(Layer.mergeAll(Sends.layer, ChangeHooks.layer)),
    Layer.provide(
      Layer.mergeAll(
        ...[Connections.layer, Counts.layer, Mailer.layer(mail), Post.layer(sendTo)],
        ...[Runs.layer, Schedules.layer, Scripts.layer, Webhooks.layer],
      ),
    ),
  )
