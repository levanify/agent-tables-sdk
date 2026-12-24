export function askBeside(button: HTMLElement): void {
  const field = button.nextElementSibling
  if (field instanceof HTMLInputElement) field.click()
}
