import { createTransport } from 'nodemailer'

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
  return async ({ to, subject, text }) => {
    await transport.sendMail({
      from,
      // As an object it is one address, whatever is in it.
      to: { name: '', address: to },
      subject: subject.replaceAll(/[\s\p{Cc}]+/gu, ' '),
      text,
      // Asks programs that answer by themselves not to.
      headers: { 'Auto-Submitted': 'auto-generated' },
    })
  }
}
/** The code of a refusal that trying again does not change, such as an address that is not there. */
export function refusedFor(error: unknown): number | undefined {
  const code = typeof error === 'object' && error !== null && 'responseCode' in error ? error.responseCode : undefined
  return typeof code === 'number' && code >= 500 ? code : undefined
}
