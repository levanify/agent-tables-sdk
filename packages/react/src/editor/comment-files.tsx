import { type HeldFile, sizeText } from '@agent-tables/engine'
import { type ReactNode, useState } from 'react'
import { Download, Thumb, Viewer } from '../cells/files.tsx'
import { IconPress } from '../controls/press.tsx'

/** The files of a comment. With `remove`, while it is written, they can be taken out again. */
export function CommentFiles({
  files,
  remove,
}: {
  readonly files: readonly HeldFile[]
  readonly remove?: (file: HeldFile) => void
}): ReactNode {
  const [viewed, view] = useState<string>()
  if (files.length === 0) return null
  return (
    <div className="at-files">
      <ul aria-label="Files of this comment">
        {files.map((file) => (
          <li key={file.id}>
            <button
              type="button"
              className="ao-press"
              aria-label={`Look at ${file.name}`}
              onClick={() => view(file.id)}
            >
              <Thumb file={file} />
            </button>
            <span className="at-cut" title={`${file.name}, ${sizeText(file.size)}`}>
              {file.name}
            </span>
            <Download file={file} />
            {remove === undefined ? null : (
              <IconPress icon="close" says={`Remove ${file.name}`} onPress={() => remove(file)} />
            )}
          </li>
        ))}
      </ul>
      {viewed === undefined ? null : <Viewer files={files} start={viewed} close={() => view(undefined)} />}
    </div>
  )
}
