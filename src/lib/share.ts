/**
 * "Share on X" after a confirmed claim. It opens X's own compose page with the
 * text filled in; the user decides whether to post. The text carries only the
 * confirmed amount: never a wallet address or signature (a shared amount plus
 * an address would undo what Privacy Rings hides).
 */
import { env, APP_NAME, type Cluster } from '../config/env'
import { formatSol } from './format'

export type ShareKind = 'rent' | 'cleanup' | 'incinerator' | 'security' | 'sweep' | 'dust'

const WHAT: Record<ShareKind, string> = {
  sweep: 'Smelted every wallet',
  cleanup: 'Swept my wallets',
  rent: 'Claimed back',
  incinerator: 'Smelted my junk tokens down to',
  security: 'Cleaned up my wallet approvals and got back',
  dust: 'Turned my dust into',
}

export interface ShareInput {
  kind: ShareKind
  lamports: number
  usd: number | null
  /** How many accounts, tokens or approvals were cleaned, when known. */
  items?: number
  cluster?: Cluster
  /** A local mainnet fork: the amount isn't real, so the post says so. */
  fork?: boolean
  handle?: string
  url?: string
}

export function claimText(i: ShareInput): string {
  const handle = i.handle ?? env.xHandle
  const url = i.url ?? env.appUrl
  const cluster = i.cluster ?? env.cluster
  const sol = `${formatSol(i.lamports, { unmasked: true })} SOL`
  const usd = i.usd != null && i.usd >= 0.01 ? ` (≈ $${i.usd.toFixed(2)})` : ''
  const amount = `${sol}${usd}`
  const lead =
    i.kind === 'sweep' || i.kind === 'cleanup'
      ? `${WHAT[i.kind]} in one go and got back ${amount}`
      : `${WHAT[i.kind]} ${amount}`
  const items = i.items && i.items > 1 ? ` ${i.items} things cleaned up.` : ''
  const by = handle ? `with @${handle}` : `with ${APP_NAME}`
  const net = cluster === 'devnet' ? ' (devnet)' : (i.fork ?? env.fork) ? ' (test fork)' : ''
  return [`🔥 ${lead} ${by}${net}.${items}`, url].filter(Boolean).join('\n\n')
}

export function shareUrl(text: string): string {
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}`
}
