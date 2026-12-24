/** How a page inside another one says its height: {"kind": "agent-tables-height", "height": 640}. */
export const heightKind = 'agent-tables-height'

const escaped = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
/** What to paste into another site to show a page there. The script keeps the frame as high as the page in it. */
export function embedCode(address: string, title: string): string {
  const { origin } = new URL(address)
  return `<iframe src="${escaped(address)}" title="${escaped(title)}" style="width: 100%; height: 600px; border: 0"></iframe>
<script>
  addEventListener('message', ({ origin, source, data }) => {
    if (origin !== '${origin}' || data?.kind !== '${heightKind}') return
    for (const frame of document.querySelectorAll('iframe'))
      if (frame.contentWindow === source) frame.style.height = Number(data.height) + 'px'
  })
</script>`
}
