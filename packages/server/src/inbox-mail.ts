import { type InboxItem, inboxText } from '@agent-tables/engine'

/** Sends one mail. */
export type Mail = (message: { to: string; subject: string; text: string }) => Promise<void>

/** People choose names, and a line break in one must not start a new header or a new line of the mail. */
const oneLine = (text: string, most: number): string => {
  const line = text.replaceAll(/[\s\p{Cc}]+/gu, ' ').trim()
  return line.length > most ? `${line.slice(0, most).toWellFormed()}…` : line
}
/** One mail for everything that is unread. */
export function messageOf(items: readonly InboxItem[], count: number, origin: string) {
  const lines = items.map((item) => {
    const said = item.text === undefined || item.text === '' ? '' : `\n  "${oneLine(item.text, 300)}"`,
      where = `${item.tableName} in ${item.title}`
    return `${oneLine(inboxText(item), 300)} (${oneLine(where, 200)})${said}\n  ${origin}/#${item.base}/${item.table}/${item.record}`
  })
  const [first] = items
  const rest = count - items.length
  return {
    subject:
      count === 1 && first !== undefined
        ? oneLine(`${inboxText(first)} in ${first.title}`, 150)
        : `${count} notifications in Agent Tables`,
    text: [
      ...lines,
      ...(rest === 0 ? [] : [`There are ${rest} more at ${origin}`]),
      `To switch these mails off, open ${origin}, press the bell and then Settings.`,
    ].join('\n\n'),
  }
}
