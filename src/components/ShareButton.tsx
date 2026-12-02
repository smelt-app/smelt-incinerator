import { claimText, shareUrl, type ShareKind } from '../lib/share'

/** Opens X's compose page with the confirmed claim filled in. The user decides whether to post. */
export function ShareButton({ kind, lamports, usd, items }: { kind: ShareKind; lamports: number; usd: number | null; items?: number }) {
  return (
    <a
      href={shareUrl(claimText({ kind, lamports, usd, items }))}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex h-9 items-center gap-2 rounded-full border border-line px-3.5 text-sm text-fg transition hover:border-line-strong"
    >
      <svg viewBox="0 0 24 24" className="size-3.5" fill="currentColor" aria-hidden>
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
      </svg>
      Share on X
    </a>
  )
}
