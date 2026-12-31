import { Context, Effect, Layer, Schema } from 'effect'
import { createTransport } from 'nodemailer'
import { type Answer, refusedFor } from '../rules/sending.ts'

/** Sends one email to one address. It throws if the mail server does not take it. */
export type Mail = (message: { to: string; subject: string; text: string }) => Promise<void>

/** Sends over SMTP. `url` is such as smtps://user:password@smtp.example.com. */
export function smtpMail(url: string, from: string): Mail {
  const transport = createTransport({
    url,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  })
  // What is wrong with the message itself rejects too.
  return (message) =>
    Promise.try(() => {
      const { to, subject, text } = message
      return transport.sendMail({
        from,
        // As an object it is one address, whatever is in it.
        to: { name: '', address: to },
        subject: subject.replaceAll(/[\s\p{Cc}]+/gu, ' '),
        text,
        // Asks programs that answer by themselves not to.
        headers: { 'Auto-Submitted': 'auto-generated' },
      })
    }).then(() => undefined)
}

/** What it said is not kept, because it can name the account that sends. */
class NotTaken extends Schema.TaggedError<NotTaken, { readonly brand: unique symbol }>()('NotTaken', {
  code: Schema.UndefinedOr(Schema.Finite),
}) {}
export const noMail = 'This server has no mail set up. Its owner can do that with SMTP_URL and MAIL_FROM'

/** The mail server, if there is one. */
export class Mailer extends Context.Service<
  Mailer,
  {
    readonly canMail: boolean
    /** It goes on when the server stops, because nobody knows then whether it was taken. */
    readonly send: (message: Parameters<Mail>[0]) => Effect.Effect<Answer>
  }
>()('tables/Mailer') {
  static readonly layer = (mail?: Mail) =>
    Layer.succeed(
      Mailer,
      Mailer.of({
        canMail: mail !== undefined,
        send: (message) =>
          mail === undefined
            ? Effect.succeed({ problem: noMail })
            : Effect.tryPromise({
                try: () => mail(message),
                catch: (error) => new NotTaken({ code: refusedFor(error) }),
              }).pipe(
                Effect.match({
                  onSuccess: () => ({}),
                  onFailure: ({ code }) =>
                    code === undefined
                      ? { problem: 'The mail server did not take this', tryAgain: true }
                      : { problem: `The mail server refused this, with the code ${code}` },
                }),
              ),
      }),
    )
}
