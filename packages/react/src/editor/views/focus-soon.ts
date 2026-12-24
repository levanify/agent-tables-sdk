/** After a move with a key, the record may be drawn in another place. This gives the keyboard back to it. */
export function focusSoon(box: HTMLElement | null, record: string): void {
  requestAnimationFrame(() => {
    box?.querySelector<HTMLElement>(`[data-record="${CSS.escape(record)}"]`)?.focus()
  })
}
