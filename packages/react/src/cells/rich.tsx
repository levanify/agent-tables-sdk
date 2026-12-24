import { type ReactNode, useState } from 'react'
import { Press } from '../controls/press.tsx'
import { say } from '../words/say.ts'
import { type Block, type Inline, type Item, readMarkdown } from './markdown.ts'

const tags = { bold: 'strong', italic: 'em', struck: 's' } as const
/** Every part is a React element, and React writes text as text. Nothing here takes HTML. */
const parts = (all: readonly Inline[]): ReactNode =>
  all.map((part, at) => {
    if (typeof part === 'string') return part
    if (part.kind === 'code') return <code key={at}>{part.text}</code>
    if (part.kind === 'link')
      return (
        <a key={at} href={part.to} target="_blank" rel="noreferrer noopener">
          {parts(part.parts)}
        </a>
      )
    const Tag = tags[part.kind]
    return <Tag key={at}>{parts(part.parts)}</Tag>
  })
const ListItem = ({ item: { parts: said, level, done } }: { readonly item: Item }): ReactNode => (
  <li data-box={done !== undefined} style={level === 0 ? undefined : { marginInlineStart: `${level * 1.4}em` }}>
    {done === undefined ? null : (
      <input type="checkbox" checked={done} disabled aria-label={done ? say('Done') : say('Not done')} />
    )}
    {parts(said)}
  </li>
)
const shown = (blocks: readonly Block[]): ReactNode =>
  blocks.map((block, at) => {
    if (block.kind === 'break') return <hr key={at} />
    if (block.kind === 'quote') return <blockquote key={at}>{shown(block.blocks)}</blockquote>
    if (block.kind === 'heading')
      // The page has headings of its own above these.
      return (
        <p key={at} role="heading" aria-level={Math.min(6, block.level + 3)} data-level={block.level}>
          {parts(block.parts)}
        </p>
      )
    if (block.kind === 'code')
      return (
        <pre key={at}>
          <code>{block.text}</code>
        </pre>
      )
    if (block.kind === 'lines')
      return (
        <p key={at}>
          {block.lines.map((line, index) => (
            <span key={index}>
              {index === 0 ? null : <br />}
              {parts(line)}
            </span>
          ))}
        </p>
      )
    const items = block.items.map((item, index) => <ListItem key={index} item={item} />)
    return block.numbered ? (
      <ol key={at} start={block.start}>
        {items}
      </ol>
    ) : (
      <ul key={at}>{items}</ul>
    )
  })
export const Markdown = ({ text }: { readonly text: string }): ReactNode => (
  <div className="at-rich">{shown(readMarkdown(text))}</div>
)
/** Shows rich text, and the box to write it in when somebody asks for that. */
export function RichField({
  text,
  name,
  children,
}: {
  readonly text: string
  readonly name: string
  /** The box. It keeps what was written when the person leaves it. */
  readonly children: ReactNode
}): ReactNode {
  const [isWriting, write] = useState(false)
  if (isWriting)
    return (
      <div
        className="ao-field"
        ref={(box) => {
          if (box !== null && !box.contains(document.activeElement)) box.querySelector('textarea')?.focus()
        }}
        onBlur={() => write(false)}
      >
        {children}
        <span className="ao-quiet">{say('# Heading, **bold**, *italic*, [link](https://…), - list, - [ ] box')}</span>
      </div>
    )
  return (
    <>
      {text === '' ? null : <Markdown text={text} />}
      <span>
        <Press
          look="plain"
          says={text === '' ? say('Write {name}', { name }) : say('Change {name}', { name })}
          onPress={() => write(true)}
        />
      </span>
    </>
  )
}
