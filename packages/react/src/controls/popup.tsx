import { type ReactNode, useState } from 'react'
import { Icon, type IconName } from './icon.tsx'

/** Opens beside the element it is in, and moves back onto the page where it would stick out. */
function openBeside(popup: HTMLElement | null): void {
  const beside = popup?.parentElement?.getBoundingClientRect()
  if (popup === null || beside === undefined || popup.matches(':popover-open')) return
  popup.showPopover()
  const { width, height } = popup.getBoundingClientRect()
  const below = beside.bottom + 4,
    fits = below + height <= innerHeight - 8
  popup.style.left = `${Math.max(8, Math.min(beside.left, innerWidth - width - 8))}px`
  popup.style.top = `${Math.max(8, fits ? below : Math.min(beside.top - height - 4, innerHeight - height - 8))}px`
  popup.querySelector<HTMLElement>('[data-start]')?.focus()
}
export function Popup({
  says,
  close,
  children,
  wide,
}: {
  readonly says: string
  readonly close: () => void
  readonly children: ReactNode
  readonly wide?: boolean
}): ReactNode {
  return (
    <div
      ref={openBeside}
      popover="auto"
      role="dialog"
      aria-label={says}
      className="at-popup"
      data-wide={wide}
      onToggle={(event) => {
        if (event.target === event.currentTarget && event.newState === 'closed') close()
      }}
      // What happens in here is not meant for the cell or card underneath.
      onKeyDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onCopy={(event) => event.stopPropagation()}
      onPaste={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  )
}
/** A button with a popup. Its content gets a function that closes it. */
export function PopupPress({
  says,
  label = says,
  icon,
  on,
  shown,
  wide,
  children,
}: {
  readonly says: string
  /** The full name, for who cannot see where the button is. */
  readonly label?: string
  readonly icon?: IconName
  readonly on?: boolean
  /** False leaves only the icon. */
  readonly shown?: boolean
  readonly wide?: boolean
  readonly children: (close: () => void) => ReactNode
}): ReactNode {
  const [isOpen, setOpen] = useState(false)
  const close = () => setOpen(false)
  return (
    <span className="at-anchor">
      <button
        type="button"
        className="ao-press"
        title={shown === false ? says : undefined}
        aria-label={shown === false || label !== says ? label : undefined}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        data-on={on}
        onClick={() => setOpen(true)}
      >
        {icon === undefined ? null : <Icon name={icon} />}
        {shown === false ? null : says}
      </button>
      {isOpen ? (
        <Popup says={says} close={close} {...(wide === undefined ? {} : { wide })}>
          {children(close)}
        </Popup>
      ) : null}
    </span>
  )
}
export function MenuItem({
  says,
  icon,
  onPress,
  off,
}: {
  readonly says: string
  readonly icon?: IconName
  readonly onPress: () => void
  readonly off?: boolean
}): ReactNode {
  return (
    <button type="button" className="ao-press at-menu-item" disabled={off} onClick={onPress}>
      {icon === undefined ? null : <Icon name={icon} />}
      {says}
    </button>
  )
}
