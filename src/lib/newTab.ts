/**
 * Links marked target="_blank" (Share on X, Solscan, the explorer) must never
 * replace the app: some embedded browsers load them in the same tab. One
 * listener opens them through window.open instead, which makes a real new tab,
 * and leaves the normal link behaviour as the fallback if that is blocked.
 */
export function installNewTabLinks(doc: Document = document): () => void {
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const a = (e.target as Element | null)?.closest?.('a[target="_blank"]') as HTMLAnchorElement | null
    if (!a?.href || !/^https?:/i.test(a.href)) return
    const w = doc.defaultView?.open(a.href, '_blank')
    if (!w) return // blocked: let the link open the usual way
    w.opener = null // same protection as rel="noopener"
    e.preventDefault()
  }
  doc.addEventListener('click', onClick)
  return () => doc.removeEventListener('click', onClick)
}
