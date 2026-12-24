import type { AppName } from './model.ts'
import { type Refusal, refuse } from './refusal.ts'
import type { Json } from './tree.ts'

/** What a step says to a service, in one field. */
export interface AppField {
  readonly key: string
  readonly name: string
  readonly hint?: string
  readonly needed?: boolean
  readonly isLong?: boolean
  /** What the service takes at most. Longer text is cut. */
  readonly most: number
}
/** What the server keeps for a connection. All of it is secret. */
export interface Kept {
  readonly address: string
  readonly account?: string | undefined
  readonly token?: string | undefined
}
interface AppRequest {
  readonly url: string
  readonly headers?: Readonly<Record<string, string>>
  readonly body: Json
}
type Values = Readonly<Record<string, string>>
/** A service that workflows can use. A new one is a new entry here, and its name in `appNames`. */
export interface App {
  readonly title: string
  readonly does: string
  readonly makes: 'message' | 'issue' | 'page'
  /** Where people find what a connection needs. */
  readonly how: string
  /** What the address is called, and the usual one if there is one. */
  readonly address: { readonly name: string; readonly usual?: string }
  readonly account?: string
  readonly token?: string
  readonly fields: readonly AppField[]
  readonly request: (kept: Kept, values: Values) => AppRequest | Refusal
  /** What is wrong, for a service that answers 200 to everything. */
  readonly wrong?: (answer: Json) => string | undefined
}

const message = (most: number): AppField => ({
  key: 'text',
  name: 'Message',
  needed: true,
  isLong: true,
  most,
})
const title = (most: number): AppField => ({ key: 'title', name: 'Title', needed: true, most })
const details = (most: number): AppField => ({ key: 'text', name: 'Details', isLong: true, most })
const bearer = (token = '') => ({ Authorization: `Bearer ${token}` })
const under = ({ address }: Kept, path: string): string => `${address.replace(/\/+$/, '')}${path}`
const linesOf = (text = ''): readonly string[] => text.split(/\r?\n/).filter((line) => line.trim() !== '')

export const apps: Readonly<Record<AppName, App>> = {
  // https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks
  slack: {
    title: 'Slack',
    does: 'Post a message',
    makes: 'message',
    how: 'In Slack, make an app with an incoming webhook for the channel and copy its webhook URL.',
    address: { name: 'Webhook URL' },
    fields: [message(30_000)],
    request: ({ address }, { text = '' }) => ({
      url: address,
      // https://docs.slack.dev/messaging/formatting-message-text: these three, or a value could call the whole channel.
      body: { text: text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') },
    }),
  },
  // https://learn.microsoft.com/microsoftteams/platform/webhooks-and-connectors/how-to/connectors-using#send-adaptive-cards-using-an-incoming-webhook
  teams: {
    title: 'Microsoft Teams',
    does: 'Post a message',
    makes: 'message',
    how: 'In Teams, open the Workflows app, take the template “Send webhook alerts to a channel” and copy its webhook link.',
    address: { name: 'Webhook URL' },
    fields: [message(20_000)],
    request: ({ address }, { text = '' }) => ({
      url: address,
      body: {
        type: 'message',
        attachments: [
          {
            contentType: 'application/vnd.microsoft.card.adaptive',
            contentUrl: null,
            content: {
              $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
              type: 'AdaptiveCard',
              version: '1.2',
              body: [{ type: 'TextBlock', text, wrap: true }],
            },
          },
        ],
      },
    }),
  },
  // https://docs.discord.com/developers/resources/webhook#execute-webhook
  discord: {
    title: 'Discord',
    does: 'Post a message',
    makes: 'message',
    how: 'In Discord, open the settings of the channel, then Integrations and Webhooks, and copy the webhook URL.',
    address: { name: 'Webhook URL' },
    fields: [message(2_000)],
    // Without allowed_mentions, a value could call everybody.
    request: ({ address }, { text = '' }) => ({
      url: address,
      body: { content: text, allowed_mentions: { parse: [] } },
    }),
  },
  // https://developers.google.com/workspace/chat/quickstart/webhooks
  googleChat: {
    title: 'Google Chat',
    does: 'Post a message',
    makes: 'message',
    how: 'In Google Chat, open the space, then Apps & integrations and Webhooks, and copy the address.',
    address: { name: 'Webhook URL' },
    fields: [message(4_000)],
    // https://developers.google.com/workspace/chat/format-messages: "<users/all>" calls everybody, and nothing escapes
    // it, so a sign that cannot be seen breaks it up.
    request: ({ address }, { text = '' }) => ({ url: address, body: { text: text.replaceAll('<', '<\u200B') } }),
  },
  // https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-post
  // https://developer.atlassian.com/cloud/jira/platform/basic-auth-for-rest-apis/
  jira: {
    title: 'Jira',
    does: 'Make an issue',
    makes: 'issue',
    how: 'Make an API token in the security settings of your Atlassian account.',
    address: { name: 'Address of your site, such as https://example.atlassian.net' },
    account: 'Email address of the account',
    token: 'API token',
    fields: [
      { key: 'project', name: 'Project', hint: 'Its key, such as OPS', needed: true, most: 100 },
      { key: 'type', name: 'Type of issue', hint: 'Task if left out', most: 100 },
      title(255),
      details(30_000),
    ],
    request: ({ address, account = '', token = '' }, { project = '', type = '', title = '', text }) => ({
      url: `${new URL(address).origin}/rest/api/3/issue`,
      headers: { Authorization: `Basic ${btoa(`${account}:${token}`)}` },
      body: {
        fields: {
          project: { key: project.trim() },
          issuetype: { name: type.trim() || 'Task' },
          // One line only.
          summary: title.replaceAll(/\s+/g, ' ').trim(),
          ...(linesOf(text).length === 0
            ? {}
            : {
                description: {
                  type: 'doc',
                  version: 1,
                  content: linesOf(text).map((line) => ({
                    type: 'paragraph',
                    content: [{ type: 'text', text: line }],
                  })),
                },
              }),
        },
      },
    }),
  },
  // https://docs.github.com/en/rest/issues/issues#create-an-issue
  github: {
    title: 'GitHub',
    does: 'Make an issue',
    makes: 'issue',
    how: 'Make a fine-grained token that may write the issues of the repository.',
    address: { name: 'Address of the API', usual: 'https://api.github.com' },
    token: 'Token',
    fields: [
      { key: 'repository', name: 'Repository', hint: 'Such as owner/name', needed: true, most: 200 },
      title(250),
      details(60_000),
      { key: 'labels', name: 'Labels', hint: 'With commas in between', most: 1_000 },
    ],
    request: (kept, { repository = '', title = '', text = '', labels = '' }) => {
      const parts = repository.trim().split('/')
      if (parts.length !== 2 || !parts.every((part) => /^[\w.-]+$/.test(part) && !/^\.+$/.test(part)))
        return refuse('invalid', `GitHub needs a repository such as owner/name, not "${repository}"`)
      const named = labels
        .split(',')
        .map((label) => label.trim())
        .filter((label) => label !== '')
      return {
        url: under(kept, `/repos/${parts.join('/')}/issues`),
        headers: {
          ...bearer(kept.token),
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2026-03-10',
          'User-Agent': 'agent-tables',
        },
        body: { title, body: text, ...(named.length === 0 ? {} : { labels: named }) },
      }
    },
  },
  // https://linear.app/developers/graphql
  linear: {
    title: 'Linear',
    does: 'Make an issue',
    makes: 'issue',
    how: 'Make a personal API key in the settings of Linear.',
    address: { name: 'Address of the API', usual: 'https://api.linear.app/graphql' },
    token: 'API key',
    fields: [
      {
        key: 'team',
        name: 'ID of the team',
        hint: 'In Linear, use “Copy model UUID” on the team',
        needed: true,
        most: 100,
      },
      title(250),
      details(60_000),
    ],
    request: ({ address, token = '' }, { team = '', title = '', text = '' }) => ({
      url: address,
      // A personal key goes without "Bearer".
      headers: { Authorization: token },
      body: {
        query: 'mutation ($input: IssueCreateInput!) { issueCreate(input: $input) { success } }',
        variables: { input: { teamId: team.trim(), title, description: text } },
      },
    }),
    wrong: (answer) => {
      const { errors } = (answer ?? {}) as { readonly errors?: readonly { readonly message?: string }[] }
      return Array.isArray(errors) && errors.length > 0 ? String(errors[0]?.message ?? 'It was refused') : undefined
    },
  },
  // https://developers.notion.com/reference/post-page
  notion: {
    title: 'Notion',
    does: 'Add a page to a database',
    makes: 'page',
    how: 'Make an internal integration in Notion, copy its token, and give the integration access to the database.',
    address: { name: 'Address of the API', usual: 'https://api.notion.com' },
    token: 'Token',
    fields: [
      {
        key: 'database',
        name: 'ID of the data source',
        hint: 'In the settings of the database, under data sources',
        needed: true,
        most: 100,
      },
      title(2_000),
      details(100_000),
    ],
    request: (kept, { database = '', title = '', text }) => ({
      url: under(kept, '/v1/pages'),
      headers: { ...bearer(kept.token), 'Notion-Version': '2026-12-01' },
      body: {
        parent: { type: 'data_source_id', data_source_id: database.trim() },
        // The title has this ID in every database, whatever it is called.
        // https://developers.notion.com/reference/page-property-values
        properties: { title: { title: [{ text: { content: title } }] } },
        // https://developers.notion.com/reference/request-limits: 100 blocks of 2,000 UTF-16 units.
        children: linesOf(text)
          .flatMap((line) => line.match(/.{1,1000}/gu) ?? [])
          .slice(0, 100)
          .map((line) => ({
            object: 'block',
            type: 'paragraph',
            paragraph: { rich_text: [{ type: 'text', text: { content: line } }] },
          })),
      },
    }),
  },
}
/** The texts of a step, as long as the service takes them. */
const cut = ({ fields }: App, values: Values): Values =>
  Object.fromEntries(
    fields.flatMap(({ key, most }) => {
      const text = values[key]?.toWellFormed()
      return text === undefined ? [] : [[key, text.length > most ? `${text.slice(0, most - 1).toWellFormed()}…` : text]]
    }),
  )
/** What keeps a step from reaching its service, whatever the connection is. */
export function appProblem(name: AppName, values: Values): string | undefined {
  const app = apps[name],
    blank = app.fields.find(({ key, needed }) => needed === true && (values[key] ?? '').trim() === '')
  return blank === undefined ? undefined : `${blank.name} for ${app.title} is blank`
}
export function appRequest(name: AppName, kept: Kept, values: Values): AppRequest | Refusal {
  const problem = appProblem(name, values)
  return problem === undefined ? apps[name].request(kept, cut(apps[name], values)) : refuse('invalid', problem)
}

/** Checks what somebody wants to keep for a connection. */
export function keptIn(name: AppName, given: { readonly [Part in keyof Kept]?: string | undefined }): Kept | Refusal {
  const app = apps[name],
    address = (given.address ?? '').trim() || (app.address.usual ?? ''),
    url = URL.canParse(address) ? new URL(address) : undefined
  if (url === undefined || (url.protocol !== 'https:' && url.protocol !== 'http:'))
    return refuse('invalid', `${app.title} needs an address that starts with https:// (${app.address.name})`)
  if (url.username !== '' || url.password !== '') return refuse('invalid', 'Leave the password out of the address')
  const kept: { address: string; account?: string; token?: string } = { address }
  for (const part of ['account', 'token'] as const) {
    const wanted = app[part],
      text = (given[part] ?? '').trim()
    if (wanted === undefined) continue
    if (text === '') return refuse('invalid', `${app.title} needs this too: ${wanted}`)
    // It goes into a header.
    if (!/^[\x21-\x7e]+$/.test(text)) return refuse('invalid', `${wanted}: write it without spaces, on one line`)
    kept[part] = text
  }
  return kept
}
/** The services with what they need, for agents. */
export const describeApps = () =>
  Object.entries(apps).map(([app, { title, does, how, address, account, token, fields }]) => ({
    app,
    title,
    does,
    how,
    connection: {
      address: address.usual === undefined ? address.name : `${address.name}. Leave it out for ${address.usual}`,
      ...(account === undefined ? {} : { account }),
      ...(token === undefined ? {} : { token }),
    },
    fields: Object.fromEntries(
      fields.map(({ key, name, hint, needed }) => [
        key,
        `${name}${hint === undefined ? '' : `. ${hint}`}${needed === true ? '' : '. Can be left out'}`,
      ]),
    ),
  }))
